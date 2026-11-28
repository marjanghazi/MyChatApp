"""Resource-level authorization helpers for application routes."""

from fastapi import HTTPException

from app.db import q


def require_conversation_participant(conversation_id: str, user_id: str, *, conceal: bool = True) -> dict:
    row = q('SELECT participants FROM conversations WHERE id=%s', (conversation_id,), fetch='one')
    participants = (row or {}).get('participants') or []
    if not row:
        raise HTTPException(status_code=404, detail='Conversation not found')
    if len(participants) != 2 or conversation_id != '_'.join(sorted(participants)) or user_id not in participants:
        raise HTTPException(status_code=404 if conceal else 403, detail='Conversation not found' if conceal else 'Not a conversation participant')
    return row


def require_group_member(group_id: str, user_id: str, *, admin: bool = False, conceal: bool = True) -> dict:
    row = q('SELECT member_ids, admins, created_by FROM groups WHERE id=%s', (group_id,), fetch='one')
    if not row:
        raise HTTPException(status_code=404, detail='Group not found')
    members = row.get('member_ids') or []
    admins = row.get('admins') or []
    if user_id not in members:
        raise HTTPException(status_code=404 if conceal else 403, detail='Group not found' if conceal else 'Not a group member')
    if admin and user_id not in admins:
        raise HTTPException(status_code=403, detail='Group administrator role required')
    return row


def require_channel_member(channel_id: str, user_id: str, *, owner_or_member: bool = True, conceal: bool = True) -> dict:
    row = q('SELECT owner_id, follower_ids FROM channels WHERE id=%s', (channel_id,), fetch='one')
    if not row:
        raise HTTPException(status_code=404, detail='Channel not found')
    members = row.get('follower_ids') or []
    if owner_or_member and user_id not in members and row.get('owner_id') != user_id:
        raise HTTPException(status_code=404 if conceal else 403, detail='Channel not found' if conceal else 'Not a channel member')
    return row


def require_thread_access(thread_type: str, thread_id: str, user_id: str) -> dict | None:
    if thread_type == 'direct':
        return require_conversation_participant(thread_id, user_id)
    if thread_type == 'group':
        return require_group_member(thread_id, user_id)
    if thread_type == 'channel':
        return require_channel_member(thread_id, user_id)
    raise HTTPException(status_code=400, detail='Unsupported threadType')


def reject_identity_mismatch(requested_id: str | None, authenticated_id: str, *, field: str = 'user') -> None:
    if requested_id and requested_id != authenticated_id:
        raise HTTPException(status_code=403, detail=f'{field} does not match authenticated user')


def require_invitable_contact(inviter_id: str, target_id: str) -> None:
    inviter = q('SELECT contacts FROM users WHERE uid=%s', (inviter_id,), fetch='one')
    target = q('SELECT phone_number FROM users WHERE uid=%s', (target_id,), fetch='one')
    if not target:
        raise HTTPException(status_code=404, detail='Account not found')
    if not target.get('phone_number') or target['phone_number'] not in (inviter or {}).get('contacts', []):
        raise HTTPException(status_code=403, detail='Add this account as a contact before inviting it')
