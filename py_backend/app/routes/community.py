from fastapi import APIRouter, Depends, HTTPException

from app.db import q
from app.errors import must
from app.security.authorization import reject_identity_mismatch, require_group_member, require_invitable_contact
from app.security.request_auth import authenticated_user

router = APIRouter(prefix='/api/community', tags=['community'])


@router.post('/groups', status_code=201)
def create_group(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('name'), 'name')
    reject_identity_mismatch(body.get('creatorId'), user_id, field='Creator')
    name = body['name'].strip()
    if len(name) > 100:
        raise HTTPException(status_code=400, detail='Group name is too long')
    requested = list(dict.fromkeys([user_id, *(body.get('memberIds') or [])]))
    if any(not isinstance(uid, str) or not uid for uid in requested):
        raise HTTPException(status_code=400, detail='Invalid group member')
    for member_uid in requested:
        if member_uid != user_id:
            require_invitable_contact(user_id, member_uid)
    existing = q('SELECT uid FROM users WHERE uid=ANY(%s)', (requested,), fetch='all') or []
    if {row['uid'] for row in existing} != set(requested):
        raise HTTPException(status_code=400, detail='Every group member must be an existing account')
    row = q(
        'INSERT INTO groups(name,description,photo_url,member_ids,admins,created_by) VALUES (%s,%s,%s,%s,%s,%s) RETURNING *',
        (name, str(body.get('description') or '').strip()[:2000], '', requested, [user_id], user_id), fetch='one',
    )
    return {'id': str(row['id']), 'name': row['name'], 'memberIds': row['member_ids'], 'admins': row['admins']}


@router.patch('/groups/{group_id}/profile')
def update_group_profile(group_id: str, body: dict, user_id: str = Depends(authenticated_user)):
    require_group_member(group_id, user_id, admin=True)
    name = body.get('name')
    if name is not None and (not str(name).strip() or len(str(name).strip()) > 100):
        raise HTTPException(status_code=400, detail='Invalid group name')
    row = q(
        'UPDATE groups SET name=COALESCE(%s,name), description=COALESCE(%s,description), photo_url=COALESCE(%s,photo_url), updated_at=now() WHERE id=%s RETURNING *',
        (str(name).strip() if name is not None else None,
         str(body['description']).strip()[:2000] if body.get('description') is not None else None,
         str(body['photoURL']).strip()[:2048] if body.get('photoURL') is not None else None,
         group_id), fetch='one',
    )
    if not row:
        raise HTTPException(status_code=404, detail='Group not found')
    return {'ok': True, 'name': row['name'], 'description': row['description'], 'photoURL': row['photo_url']}


@router.post('/channels', status_code=201)
def create_channel(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('name'), 'name')
    reject_identity_mismatch(body.get('creatorId'), user_id, field='Creator')
    name = body['name'].strip()
    if len(name) > 100:
        raise HTTPException(status_code=400, detail='Channel name is too long')
    row = q(
        'INSERT INTO channels(name,description,owner_id,follower_ids) VALUES (%s,%s,%s,%s) RETURNING *',
        (name, str(body.get('description') or '').strip()[:2000], user_id, [user_id]), fetch='one',
    )
    return {'id': str(row['id']), 'name': row['name']}


@router.post('/channels/{channel_id}/follow')
def follow(channel_id: str, body: dict, user_id: str = Depends(authenticated_user)):
    reject_identity_mismatch(body.get('userId'), user_id)
    row = q('UPDATE channels SET follower_ids=array_append(follower_ids,%s), updated_at=now() WHERE id=%s AND NOT (%s = ANY(follower_ids)) RETURNING id',
            (user_id, channel_id, user_id), fetch='one')
    if not row:
        exists = q('SELECT id FROM channels WHERE id=%s', (channel_id,), fetch='one')
        if not exists:
            raise HTTPException(status_code=404, detail='Channel not found')
    return {'ok': True}


@router.post('/channels/{channel_id}/unfollow')
def unfollow(channel_id: str, body: dict, user_id: str = Depends(authenticated_user)):
    reject_identity_mismatch(body.get('userId'), user_id)
    row = q('UPDATE channels SET follower_ids=array_remove(follower_ids,%s), updated_at=now() WHERE id=%s AND owner_id<>%s RETURNING id',
            (user_id, channel_id, user_id), fetch='one')
    if not row:
        exists = q('SELECT id,owner_id FROM channels WHERE id=%s', (channel_id,), fetch='one')
        if not exists:
            raise HTTPException(status_code=404, detail='Channel not found')
        if exists['owner_id'] == user_id:
            raise HTTPException(status_code=409, detail='Channel owner cannot unfollow their channel')
    return {'ok': True}


@router.post('/groups/{group_id}/leave')
def leave(group_id: str, body: dict, user_id: str = Depends(authenticated_user)):
    reject_identity_mismatch(body.get('userId'), user_id)
    group = q('SELECT created_by,member_ids,admins FROM groups WHERE id=%s', (group_id,), fetch='one')
    if not group:
        raise HTTPException(status_code=404, detail='Group not found')
    require_group_member(group_id, user_id, conceal=False)
    next_owner = None
    if group['created_by'] == user_id:
        next_owner = next((uid for uid in (group.get('admins') or []) if uid != user_id), None)
        if next_owner is None:
            next_owner = next((uid for uid in (group.get('member_ids') or []) if uid != user_id), None)
        if next_owner is None:
            raise HTTPException(status_code=409, detail='The only group member cannot leave')
    q('UPDATE groups SET member_ids=array_remove(member_ids,%s), created_by=COALESCE(%s,created_by), admins=CASE WHEN %s IS NULL THEN array_remove(admins,%s) ELSE array_append(array_remove(admins,%s),%s) END, updated_at=now() WHERE id=%s',
      (user_id, next_owner, next_owner, user_id, next_owner, next_owner, group_id))
    return {'ok': True}


@router.post('/groups/{group_id}/members/add')
def add_member(group_id: str, body: dict, user_id: str = Depends(authenticated_user)):
    require_group_member(group_id, user_id, admin=True)
    member_uid = body.get('memberUid')
    must(member_uid, 'memberUid')
    require_invitable_contact(user_id, member_uid)
    q('UPDATE groups SET member_ids=array_append(member_ids,%s), updated_at=now() WHERE id=%s AND NOT (%s = ANY(member_ids))',
      (member_uid, group_id, member_uid))
    return {'ok': True}


@router.post('/groups/{group_id}/members/remove')
def rem_member(group_id: str, body: dict, user_id: str = Depends(authenticated_user)):
    group = require_group_member(group_id, user_id, admin=True)
    member_uid = body.get('memberUid')
    must(member_uid, 'memberUid')
    if member_uid == user_id:
        raise HTTPException(status_code=400, detail='Use Leave Group to remove yourself')
    if member_uid == group.get('created_by'):
        raise HTTPException(status_code=400, detail='Group creator cannot be removed')
    q('UPDATE groups SET member_ids=array_remove(member_ids,%s), admins=array_remove(admins,%s), updated_at=now() WHERE id=%s',
      (member_uid, member_uid, group_id))
    return {'ok': True}


@router.post('/groups/{group_id}/admins/toggle')
def tog_admin(group_id: str, body: dict, user_id: str = Depends(authenticated_user)):
    group = require_group_member(group_id, user_id, admin=True)
    member_uid = body.get('memberUid')
    must(member_uid, 'memberUid')
    if member_uid not in (group.get('member_ids') or []):
        raise HTTPException(status_code=404, detail='Group member not found')
    make_admin = bool(body.get('makeAdmin'))
    if not make_admin and member_uid == group.get('created_by'):
        raise HTTPException(status_code=400, detail='Group creator must remain an admin')
    if make_admin:
        q('UPDATE groups SET admins=array_append(admins,%s), updated_at=now() WHERE id=%s AND NOT (%s = ANY(admins))',
          (member_uid, group_id, member_uid))
    else:
        q('UPDATE groups SET admins=array_remove(admins,%s), updated_at=now() WHERE id=%s', (member_uid, group_id))
    return {'ok': True}
