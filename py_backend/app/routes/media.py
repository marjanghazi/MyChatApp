from __future__ import annotations

import base64
import binascii
import logging
import mimetypes
import os
import re
from app.security.rate_limit import enforce_rate_limit
from pathlib import Path, PurePosixPath
from urllib.parse import quote, unquote
from uuid import uuid4

from fastapi import APIRouter, Header, HTTPException, Depends
from fastapi.responses import FileResponse

from app.db import q
from app.errors import must
from app.security.authorization import require_channel_member, require_conversation_participant, require_group_member, require_thread_access
from app.security.request_auth import authenticated_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix='/api/media', tags=['media'])

STORAGE_PATH_RULES = [
    re.compile(r'^attachments/[A-Za-z0-9_-]+/[^/]+$'),
    re.compile(r'^(avatars|logos)/[A-Za-z0-9_-]+/[^/]+$'),
    re.compile(r'^(group|channel)/[A-Za-z0-9_-]+/[^/]+$'),
    re.compile(r'^direct/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+/[^/]+$'),
    re.compile(r'^(group|channel)-attachments/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+/[^/]+$'),
]
LOCAL_MEDIA_ROOT = Path(os.getenv('LOCAL_MEDIA_ROOT', str(Path(__file__).resolve().parents[2] / 'local_media')))
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
USER_STORAGE_QUOTA_BYTES = 250 * 1024 * 1024
RESOURCE_STORAGE_QUOTA_BYTES = 25 * 1024 * 1024
MAX_UPLOADS_PER_HOUR = 40
MAX_DOWNLOADS_PER_HOUR = 300

MIME_EXTENSIONS = {
    'application/octet-stream': '.bin', 'application/pdf': '.pdf',
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
    'audio/mpeg': '.mp3', 'audio/ogg': '.ogg', 'audio/webm': '.webm', 'audio/wav': '.wav',
    'video/mp4': '.mp4', 'video/webm': '.webm',
}
SAFE_INLINE_TYPES = {'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/wav', 'video/mp4', 'video/webm'}


def _rate_limit(user_id: str, action: str, limit: int) -> None:
    enforce_rate_limit(f'media:{user_id}:{action}', limit=limit, window_seconds=3600,
                       detail='Media request limit exceeded')


def assert_allowed(path: str) -> None:
    if not isinstance(path, str) or '\x00' in path or '\\' in path:
        raise HTTPException(status_code=403, detail='Invalid storage path')
    normalized = path.strip().lstrip('/')
    parts = PurePosixPath(normalized).parts
    allowed_extensions = set(MIME_EXTENSIONS.values())
    if any(part in {'', '.', '..'} for part in parts) or Path(parts[-1]).suffix.lower() not in allowed_extensions or not any(rule.fullmatch(normalized) for rule in STORAGE_PATH_RULES):
        raise HTTPException(status_code=403, detail='Storage path not allowed')


def _resolve_local_file(storage_path: str) -> Path:
    clean_path = unquote(storage_path.strip().lstrip('/'))
    assert_allowed(clean_path)
    file_path = (LOCAL_MEDIA_ROOT / clean_path).resolve()
    root = LOCAL_MEDIA_ROOT.resolve()
    if not file_path.is_relative_to(root):
        raise HTTPException(status_code=403, detail='Invalid storage path')
    return file_path


def _local_url_for(storage_path: str) -> str:
    return f'/api/media/local/{quote(storage_path, safe="")}'


def _safe_content_type(value: str) -> str:
    normalized = (value or '').split(';', 1)[0].strip().lower()
    if normalized not in MIME_EXTENSIONS:
        raise HTTPException(status_code=400, detail='Unsupported media content type')
    return normalized


def _decode_content(data_base64: str) -> bytes:
    if not isinstance(data_base64, str) or len(data_base64) > ((MAX_UPLOAD_BYTES + 2) // 3) * 4:
        raise HTTPException(status_code=413, detail='Media file exceeds the upload limit')
    try:
        content = base64.b64decode(data_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail='Invalid base64 media content') from exc
    if not content:
        raise HTTPException(status_code=400, detail='Media file is empty')
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail='Media file exceeds the upload limit')
    return content


def _save_local(storage_path: str, content: bytes) -> None:
    file_path = _resolve_local_file(storage_path)
    file_path.parent.mkdir(parents=True, exist_ok=True)
    file_path.write_bytes(content)


def _owned_media_paths(user_id: str):
    for folder in ('attachments', 'avatars', 'logos'):
        yield from (LOCAL_MEDIA_ROOT / folder / user_id).rglob('*') if (LOCAL_MEDIA_ROOT / folder / user_id).exists() else ()
    direct_root = LOCAL_MEDIA_ROOT / 'direct'
    if direct_root.exists():
        for thread_dir in direct_root.iterdir():
            owner_dir = thread_dir / user_id
            if owner_dir.exists():
                yield from owner_dir.rglob('*')
    for folder in ('group-attachments', 'channel-attachments'):
        root = LOCAL_MEDIA_ROOT / folder
        if root.exists():
            for thread_dir in root.iterdir():
                owner_dir = thread_dir / user_id
                if owner_dir.exists():
                    yield from owner_dir.rglob('*')


def _check_quota(user_id: str, new_bytes: int, resource_path: str = '') -> None:
    current = 0
    for path in _owned_media_paths(user_id):
        try:
            if path.is_file():
                current += path.stat().st_size
        except OSError:
            continue
    if current + new_bytes > USER_STORAGE_QUOTA_BYTES:
        raise HTTPException(status_code=413, detail='Account media storage quota exceeded')
    if resource_path.startswith(('group/', 'channel/')):
        resource_dir = (LOCAL_MEDIA_ROOT / resource_path).resolve()
        resource_size = 0
        if resource_dir.exists():
            for path in resource_dir.rglob('*'):
                try:
                    if path.is_file():
                        resource_size += path.stat().st_size
                except OSError:
                    continue
        if resource_size + new_bytes > RESOURCE_STORAGE_QUOTA_BYTES:
            raise HTTPException(status_code=413, detail='Group or channel media quota exceeded')


def _authorize_path(storage_path: str, user_id: str) -> None:
    parts = PurePosixPath(storage_path).parts
    folder = parts[0]
    if folder == 'direct':
        require_conversation_participant(parts[1], user_id)
    elif folder == 'attachments':
        owner_id = parts[1]
        if user_id != owner_id:
            binding = q(
                '''SELECT b.owner_id,m.sender_id,m.thread_type,m.thread_id,m.deleted_for_everyone
                   FROM private_media_bindings b JOIN messages m ON m.id=b.message_id
                   WHERE b.storage_path=%s AND b.owner_id=%s''',
                ('/'.join(parts), owner_id), fetch='one',
            )
            if (not binding or binding.get('owner_id') != owner_id or binding.get('sender_id') != owner_id
                    or binding.get('deleted_for_everyone')):
                raise HTTPException(status_code=404, detail='Media not found')
            require_thread_access(binding['thread_type'], binding['thread_id'], user_id)
    elif folder == 'group':
        require_group_member(parts[1], user_id)
    elif folder == 'channel':
        require_channel_member(parts[1], user_id)
    elif folder in {'group-attachments', 'channel-attachments'}:
        if folder.startswith('group-'):
            require_group_member(parts[1], user_id)
        else:
            require_channel_member(parts[1], user_id)


def _authorize_upload(folder: str, object_id: str, user_id: str) -> str:
    if folder in {'avatars', 'logos'}:
        if object_id != user_id:
            raise HTTPException(status_code=403, detail='Cannot upload media for another profile')
        return f'{folder}/{user_id}'
    if folder == 'direct':
        require_conversation_participant(object_id, user_id)
        return f'direct/{object_id}/{user_id}'
    if folder in {'attachments'}:
        if object_id != user_id:
            raise HTTPException(status_code=403, detail='Cannot upload media for another account')
        return f'attachments/{user_id}'
    if folder == 'group':
        require_group_member(object_id, user_id, admin=True)
        return f'group/{object_id}'
    if folder == 'group-attachments':
        require_group_member(object_id, user_id)
        return f'group-attachments/{object_id}/{user_id}'
    if folder == 'channel-attachments':
        channel = q('SELECT owner_id FROM channels WHERE id=%s', (object_id,), fetch='one')
        if not channel:
            raise HTTPException(status_code=404, detail='Channel not found')
        if channel.get('owner_id') != user_id:
            raise HTTPException(status_code=403, detail='Only the channel owner may publish attachments')
        return f'channel-attachments/{object_id}/{user_id}'
    if folder == 'channel':
        channel = q('SELECT owner_id FROM channels WHERE id=%s', (object_id,), fetch='one')
        if not channel:
            raise HTTPException(status_code=404, detail='Channel not found')
        if channel.get('owner_id') != user_id:
            raise HTTPException(status_code=403, detail='Only the channel owner may upload its media')
        return f'channel/{object_id}'
    raise HTTPException(status_code=400, detail='Unsupported media folder')


@router.get('/local/{encoded_path:path}')
def get_local_file(encoded_path: str, authorization: str | None = Header(default=None)):
    storage_path = unquote(encoded_path)
    file_path = _resolve_local_file(storage_path)
    root_folder = PurePosixPath(storage_path).parts[0]
    if root_folder not in {'avatars', 'logos', 'group', 'channel'}:
        user_id = authenticated_user(authorization if isinstance(authorization, str) else '')
        _authorize_path(storage_path, user_id)
        _rate_limit(user_id, 'download', MAX_DOWNLOADS_PER_HOUR)
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail='File not found')
    guessed_type = mimetypes.guess_type(file_path.name)[0] or 'application/octet-stream'
    media_type = guessed_type if guessed_type in MIME_EXTENSIONS else 'application/octet-stream'
    inline = media_type in SAFE_INLINE_TYPES
    response = FileResponse(file_path, media_type=media_type, content_disposition_type='inline' if inline else 'attachment')
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Content-Security-Policy'] = "default-src 'none'; sandbox"
    if root_folder not in {'avatars', 'logos', 'group', 'channel'}:
        response.headers['Cache-Control'] = 'private, no-store'
    return response


@router.post('/upload')
def upload(body: dict, user_id: str = Depends(authenticated_user)):
    folder = body.get('folder')
    object_id = body.get('conversationId') if folder == 'direct' else body.get('uid')
    must(folder, 'folder')
    must(object_id, 'uid' if folder != 'direct' else 'conversationId')
    content_type = _safe_content_type(body.get('contentType', ''))
    base_dir = _authorize_upload(folder, str(object_id), user_id)
    _rate_limit(user_id, 'upload', MAX_UPLOADS_PER_HOUR)
    content = _decode_content(body.get('dataBase64'))
    _check_quota(user_id, len(content), base_dir)
    storage_path = f'{base_dir}/{uuid4().hex}{MIME_EXTENSIONS[content_type]}'
    _save_local(storage_path, content)
    logger.info('media_uploaded user=%s category=%s bytes=%d', user_id, folder, len(content))
    return {'ok': True, 'url': _local_url_for(storage_path), 'path': storage_path, 'storage': 'local'}


@router.post('/upload-by-path')
def upload_by_path(body: dict, user_id: str = Depends(authenticated_user)):
    requested = body.get('storagePath')
    must(requested, 'storagePath')
    content_type = _safe_content_type(body.get('contentType', ''))
    assert_allowed(requested)
    parts = PurePosixPath(requested).parts
    if parts[0] in {'avatars', 'logos', 'attachments'} and parts[1] != user_id:
        raise HTTPException(status_code=403, detail='Cannot write media owned by another user')
    if parts[0] in {'direct', 'group-attachments', 'channel-attachments'} and parts[2] != user_id:
        raise HTTPException(status_code=403, detail='Cannot write media owned by another user')
    if parts[0] in {'avatars', 'logos', 'attachments'}:
        _authorize_upload(parts[0], parts[1], user_id)
    elif parts[0] in {'group', 'channel'}:
        _authorize_upload(parts[0], parts[1], user_id)
    else:
        _authorize_path(requested, user_id)
    _rate_limit(user_id, 'upload', MAX_UPLOADS_PER_HOUR)
    content = _decode_content(body.get('dataBase64'))
    storage_dir = str(PurePosixPath(requested).parent)
    _check_quota(user_id, len(content), storage_dir)
    storage_path = f'{storage_dir}/{uuid4().hex}{MIME_EXTENSIONS[content_type]}'
    _save_local(storage_path, content)
    logger.info('media_uploaded user=%s category=%s bytes=%d', user_id, parts[0], len(content))
    return {'ok': True, 'url': _local_url_for(storage_path), 'path': storage_path, 'storage': 'local'}


@router.post('/legacy-bindings')
def bind_legacy_attachment(body: dict, user_id: str = Depends(authenticated_user)):
    """Explicitly associate an old owner-scoped file with a sent message.

    The server cannot inspect encrypted direct-message plaintext to verify the
    file reference. This owner-authorized operation is the recovery boundary;
    the specific message's current membership is checked on every later read.
    """
    storage_path = body.get('storagePath')
    message_id = body.get('messageId')
    must(storage_path, 'storagePath')
    must(message_id, 'messageId')
    assert_allowed(storage_path)
    parts = PurePosixPath(storage_path).parts
    if len(parts) != 3 or parts[0] != 'attachments' or parts[1] != user_id:
        raise HTTPException(status_code=403, detail='Only the owner can bind a legacy attachment')
    file_path = _resolve_local_file(storage_path)
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail='Media not found')
    message = q(
        'SELECT id,sender_id,thread_type,thread_id,deleted_for_everyone FROM messages WHERE id=%s',
        (message_id,), fetch='one',
    )
    if not message:
        raise HTTPException(status_code=404, detail='Message not found')
    if message.get('sender_id') != user_id:
        raise HTTPException(status_code=403, detail='Only the original sender can bind this attachment')
    if message.get('deleted_for_everyone'):
        raise HTTPException(status_code=409, detail='Cannot bind an attachment to a deleted message')
    if message.get('thread_type') not in {'direct', 'group', 'channel'}:
        raise HTTPException(status_code=400, detail='Unsupported message thread')
    require_thread_access(message['thread_type'], message['thread_id'], user_id)
    _rate_limit(user_id, 'bind', 100)
    inserted = q(
        '''INSERT INTO private_media_bindings(storage_path,owner_id,message_id)
           VALUES (%s,%s,%s) ON CONFLICT(storage_path) DO NOTHING RETURNING storage_path''',
        (storage_path, user_id, message_id), fetch='one',
    )
    if not inserted:
        existing = q('SELECT owner_id,message_id FROM private_media_bindings WHERE storage_path=%s',
                     (storage_path,), fetch='one')
        if not existing or existing.get('owner_id') != user_id or str(existing.get('message_id')) != str(message_id):
            raise HTTPException(status_code=409, detail='Legacy attachment is already bound to another message')
    logger.info('legacy_media_bound user=%s thread_type=%s', user_id, message['thread_type'])
    return {'ok': True, 'alreadyBound': not bool(inserted)}


@router.post('/delete-by-path')
def delete_by_path(body: dict, user_id: str = Depends(authenticated_user)):
    storage_path = body.get('storagePath')
    must(storage_path, 'storagePath')
    assert_allowed(storage_path)
    parts = PurePosixPath(storage_path).parts
    if parts[0] in {'avatars', 'logos', 'attachments'} and parts[1] != user_id:
        raise HTTPException(status_code=403, detail='Cannot delete media owned by another user')
    if parts[0] in {'direct', 'group-attachments', 'channel-attachments'} and parts[2] != user_id:
        raise HTTPException(status_code=403, detail='Cannot delete media owned by another user')
    if parts[0] == 'direct':
        require_conversation_participant(parts[1], user_id)
    if parts[0] == 'group':
        require_group_member(parts[1], user_id, admin=True)
    if parts[0] == 'group-attachments':
        require_group_member(parts[1], user_id)
    if parts[0] == 'channel':
        channel = q('SELECT owner_id FROM channels WHERE id=%s', (parts[1],), fetch='one')
        if not channel or channel.get('owner_id') != user_id:
            raise HTTPException(status_code=403, detail='Only the channel owner may delete its media')
    if parts[0] == 'channel-attachments':
        require_channel_member(parts[1], user_id)
    file_path = _resolve_local_file(storage_path)
    if file_path.exists():
        file_path.unlink()
        logger.info('media_deleted user=%s category=%s', user_id, parts[0])
    return {'ok': True}
