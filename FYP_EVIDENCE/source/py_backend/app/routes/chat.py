"""Chat routes with E2EE envelope support.

Direct sends and edits require authenticated protocol v2 envelopes.
Community threads remain outside the direct-message E2EE demonstration.
"""

from fastapi import APIRouter, HTTPException, Depends
from pydantic import ValidationError
from psycopg2.errors import UniqueViolation
from app.schemas.e2ee import EncryptedEnvelope
from app.security.request_auth import authenticated_user
from app.security.rate_limit import enforce_rate_limit
from app.security.authorization import reject_identity_mismatch, require_thread_access, require_conversation_participant
from app.db import q
from app.errors import must, must_thread_type

router = APIRouter(prefix='/api/chat', tags=['chat'])
ALLOWED_SIGNAL_TYPES={'offer','answer','candidate','ice','hangup'}
def _assert_e2ee_payload(payload: dict) -> None:
    try:
        EncryptedEnvelope.model_validate(payload)
    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=400, detail='Invalid protocol v2 encrypted envelope') from exc


def _assert_context(payload: dict, thread_id: str, sender: str, recipient: str):
    _assert_e2ee_payload(payload)
    if (payload['thread_id'], payload['sender_user_id'], payload['recipient_user_id']) != (thread_id, sender, recipient):
        raise HTTPException(status_code=400, detail='Encrypted envelope participants do not match the request')
    if thread_id != '_'.join(sorted([sender, recipient])):
        raise HTTPException(status_code=400, detail='Invalid direct conversation identifier')
    registered = q('SELECT bundle FROM crypto_public_identities WHERE user_id=%s AND suite_id=%s', (sender, payload['suite_id']), fetch='one')
    if not registered or registered['bundle'] != payload['sender_bundle']:
        raise HTTPException(status_code=400, detail='Sender identity must be registered before sending')
    registered_recipient = q('SELECT device_id FROM crypto_public_identities WHERE user_id=%s AND suite_id=%s',
                             (recipient, payload['suite_id']), fetch='one')
    if not registered_recipient or registered_recipient.get('device_id') != payload['recipient_device_id']:
        raise HTTPException(status_code=409, detail='Contact encryption identity changed. Verify the safety number before retrying.')


def _normalize_signal_row(row: dict) -> dict:
    signal = dict(row or {})
    data = signal.pop('data', None)
    if isinstance(data, dict):
        for key, value in data.items():
            if key not in signal:
                signal[key] = value
    signal['createdAt'] = signal.pop('created_at', None)
    signal['from'] = signal.pop('sender', signal.get('from'))
    signal['to'] = signal.pop('receiver', signal.get('to'))
    return signal


def _normalize_message_row(row: dict) -> dict:
    """Normalize DB row shape to frontend message contract fields."""
    msg = dict(row or {})
    body = msg.pop('body', None)
    # Preserve server-owned routing metadata separately before merging the
    # encrypted envelope. Protocol v2 also has an authenticated ``thread_id``;
    # dropping it makes every client-side context verification fail.
    server_thread_type = msg.pop('thread_type', None)
    server_thread_id = msg.pop('thread_id', None)
    if isinstance(body, dict):
        for key, value in body.items():
            if key not in msg:
                msg[key] = value
    msg['createdAt'] = msg.pop('created_at', None)
    msg['editedAt'] = msg.pop('edited_at', None)
    msg['deletedAt'] = msg.pop('deleted_at', None)
    msg['senderId'] = msg.pop('sender_id', None)
    msg['receiverId'] = msg.pop('receiver_id', None)
    msg['senderName'] = msg.pop('sender_name', None)
    msg['threadType'] = server_thread_type
    msg['threadId'] = server_thread_id
    msg['deliveredTo'] = msg.pop('delivered_to', []) or []
    msg['readBy'] = msg.pop('read_by', []) or []
    msg['deletedFor'] = msg.pop('deleted_for', []) or []
    msg['deletedForEveryone'] = bool(msg.pop('deleted_for_everyone', False))
    return msg

@router.post('/messages/send')
def send(body: dict, user_id: str = Depends(authenticated_user)):
    enforce_rate_limit(f'messages:{user_id}', limit=120, window_seconds=60,
                       detail='Message send rate limit exceeded')
    # Store encrypted payload as-is; backend does not decrypt content.
    tt=body.get('threadType'); must_thread_type(tt); must(body.get('threadId'),'threadId')
    reject_identity_mismatch(body.get('actorUid'), user_id, field='Sender')
    payload=body.get('payload') or {}
    has_envelope = all(payload.get(k) for k in ['ciphertext_b64', 'nonce_b64', 'aad_b64'])

    if tt == 'direct':
        target_uid = body.get('targetUid')
        must(target_uid, 'targetUid')
        if target_uid == user_id:
            raise HTTPException(status_code=400, detail='Cannot send a direct message to yourself')
        if body['threadId'] != '_'.join(sorted([user_id, target_uid])):
            raise HTTPException(status_code=400, detail='Invalid direct conversation identifier')
        target = q('SELECT uid,display_name,phone_number FROM users WHERE uid=%s', (target_uid,), fetch='one')
        if not target:
            raise HTTPException(status_code=404, detail='Recipient not found')
        sender = q('SELECT display_name,phone_number FROM users WHERE uid=%s', (user_id,), fetch='one') or {}
        current = q('SELECT participants FROM conversations WHERE id=%s', (body['threadId'],), fetch='one')
        if current and set(current.get('participants') or []) != {user_id, target_uid}:
            raise HTTPException(status_code=404, detail='Conversation not found')
        _assert_context(payload, body['threadId'], user_id, target_uid)
    else:
        thread = require_thread_access(tt, body['threadId'], user_id)
        if tt == 'channel' and thread.get('owner_id') != user_id:
            raise HTTPException(status_code=403, detail='Only the channel owner may publish posts')
        sender = q('SELECT display_name FROM users WHERE uid=%s', (user_id,), fetch='one') or {}

    if has_envelope:
        _assert_e2ee_payload(payload)
        safe_last_message = '[E2EE message]'
        safe_last_type = 'e2ee'
    else:
        safe_last_message = payload.get('text', '')
        safe_last_type = payload.get('type')

    try:
        params = (tt,body['threadId'],user_id,body.get('targetUid'),sender.get('display_name') or '',payload,[user_id],[user_id])
        if has_envelope:
            q('''WITH receipt AS (INSERT INTO crypto_message_receipts(message_id) VALUES (%s) RETURNING message_id)
                 INSERT INTO messages(thread_type,thread_id,sender_id,receiver_id,sender_name,body,delivered_to,read_by)
                 SELECT %s,%s,%s,%s,%s,%s,%s,%s FROM receipt''', (payload['message_id'], *params))
        else:
            q('INSERT INTO messages(thread_type,thread_id,sender_id,receiver_id,sender_name,body,delivered_to,read_by) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)', params)
    except UniqueViolation as exc:
        raise HTTPException(status_code=409, detail='Encrypted message already delivered') from exc
    if tt=='direct':
      q('INSERT INTO conversations(id,participants,participant_phones,last_message,last_message_type,last_message_sender,last_message_status,last_message_at,updated_at) VALUES (%s,%s,%s,%s,%s,%s,%s,now(),now()) ON CONFLICT(id) DO UPDATE SET last_message=EXCLUDED.last_message,last_message_type=EXCLUDED.last_message_type,last_message_sender=EXCLUDED.last_message_sender,last_message_status=EXCLUDED.last_message_status,last_message_at=now(),updated_at=now()',
        (body['threadId'], [user_id,body.get('targetUid')], [sender.get('phone_number') or '',target.get('phone_number') or ''], safe_last_message, safe_last_type, user_id, 'sent'))
      q("UPDATE conversations SET unread_by=jsonb_set(COALESCE(unread_by,'{}'::jsonb),%s,to_jsonb(COALESCE((unread_by->>%s)::int,0)+1),true) WHERE id=%s",
        ([body.get('targetUid')], body.get('targetUid'), body['threadId']))
    return {'ok':True, 'encrypted': has_envelope}

@router.patch('/messages/edit')
def edit(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('messageId'), 'messageId')
    row = q('SELECT * FROM messages WHERE id=%s', (body['messageId'],), fetch='one')
    if not row:
        raise HTTPException(status_code=404, detail='Message not found')
    if row['sender_id'] != user_id:
        raise HTTPException(status_code=403, detail='Only the sender may edit a message')
    require_thread_access(row['thread_type'], row['thread_id'], user_id)
    if row.get('deleted_for_everyone'):
        raise HTTPException(status_code=400, detail='Cannot edit a deleted message')
    payload = body.get('payload') or {}
    if row['thread_type'] == 'direct':
        _assert_context(payload, row['thread_id'], user_id, row['receiver_id'])
        if body.get('text') is not None:
            raise HTTPException(status_code=400, detail='Encrypted edits must not include plaintext')
        # Replace the complete envelope, including signature and key wraps.
        # Keep only server-owned flags, never old plaintext or crypto fields.
        next_body = {k: v for k, v in (row.get('body') or {}).items() if k in {'starredBy', 'bookmarkedBy', 'flaggedBy'}}
        next_body.update(payload)
    else:
        must(body.get('text'), 'text')
        next_body = {**(row.get('body') or {}), 'text': body['text']}
    try:
        if row['thread_type'] == 'direct':
            q('''WITH receipt AS (INSERT INTO crypto_message_receipts(message_id) VALUES (%s) RETURNING message_id)
                 UPDATE messages SET body=%s, edited_at=now() WHERE id=%s AND EXISTS (SELECT 1 FROM receipt)''',
                 (payload['message_id'], next_body, body['messageId']))
        else:
            q('UPDATE messages SET body=%s, edited_at=now() WHERE id=%s', (next_body, body['messageId']))
    except UniqueViolation as exc:
        raise HTTPException(status_code=409, detail='Encrypted message identifier already used') from exc
    return {'ok': True}
@router.patch('/messages/delete-for-me')
def delme(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('messageId'),'messageId')
    row = q('SELECT thread_type,thread_id FROM messages WHERE id=%s', (body['messageId'],), fetch='one')
    if not row:
        raise HTTPException(status_code=404, detail='Message not found')
    require_thread_access(row['thread_type'], row['thread_id'], user_id)
    q('UPDATE messages SET deleted_for=array_append(deleted_for,%s) WHERE id=%s AND NOT (%s = ANY(deleted_for))',(user_id,body['messageId'],user_id))
    return {'ok':True}

@router.patch('/messages/delete-for-everyone')
def delall(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('messageId'),'messageId')
    row = q('SELECT sender_id,thread_type,thread_id FROM messages WHERE id=%s', (body['messageId'],), fetch='one')
    if not row:
        raise HTTPException(status_code=404, detail='Message not found')
    require_thread_access(row['thread_type'], row['thread_id'], user_id)
    if row.get('sender_id') != user_id:
        raise HTTPException(status_code=403, detail='Only the sender may delete a message for everyone')
    q("UPDATE messages SET deleted_for_everyone=true,deleted_at=now(),body='{}'::jsonb WHERE id=%s", (body['messageId'],))
    return {'ok':True}

@router.patch('/messages/toggle-flag')
def flag(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('messageId'),'messageId')
    must(body.get('key'),'key')
    key = str(body['key'])
    if key not in {'starredBy', 'bookmarkedBy', 'flaggedBy'}:
        raise HTTPException(status_code=400, detail='Unsupported flag key')
    row = q('SELECT body,thread_type,thread_id FROM messages WHERE id=%s', (body['messageId'],), fetch='one')
    if not row:
        raise HTTPException(status_code=404, detail='Message not found')
    require_thread_access(row['thread_type'], row['thread_id'], user_id)
    msg_body = dict(row['body'] or {})
    users = list(msg_body.get(key) or [])
    actor_uid = user_id
    if bool(body.get('alreadyFlagged')):
        users = [u for u in users if u != actor_uid]
    elif actor_uid not in users:
        users.append(actor_uid)
    msg_body[key] = users
    q('UPDATE messages SET body=%s WHERE id=%s', (msg_body, body['messageId']))
    return {'ok': True}

@router.get('/messages')
def list_messages(threadType: str, threadId: str, uid: str|None=None, user_id: str = Depends(authenticated_user)):
    """List thread messages and filter user-deleted messages for caller."""
    if uid is not None and uid != user_id:
        raise HTTPException(status_code=403, detail='Cannot read another user history')
    if threadType == 'direct':
        conversation = q('SELECT participants FROM conversations WHERE id=%s', (threadId,), fetch='one')
        if not (threadId.startswith(f'{user_id}_') or threadId.endswith(f'_{user_id}')):
            raise HTTPException(status_code=404, detail='Conversation not found')
        if conversation and user_id not in conversation['participants']:
            raise HTTPException(status_code=404, detail='Conversation not found')
        if not conversation:
            return {'messages': []}
    must_thread_type(threadType)
    if threadType != 'direct':
        require_thread_access(threadType, threadId, user_id)
    rows=q('SELECT * FROM messages WHERE thread_type=%s AND thread_id=%s ORDER BY created_at LIMIT 300', (threadType,threadId), fetch='all') or []
    rows=[r for r in rows if user_id not in (r['deleted_for'] or [])]
    return {'messages':[_normalize_message_row(r) for r in rows]}

@router.get('/call-logs')
def logs(conversationId: str, user_id: str = Depends(authenticated_user)):
    require_conversation_participant(conversationId, user_id)
    return {'logs': q('SELECT id,data,created_at FROM call_logs WHERE conversation_id=%s ORDER BY created_at DESC LIMIT 200',(conversationId,),fetch='all') or []}

@router.get('/signals')
def sig(conversationId: str, to: str, user_id: str = Depends(authenticated_user)):
    require_conversation_participant(conversationId, user_id)
    reject_identity_mismatch(to, user_id, field='Signal recipient')
    q("UPDATE call_sessions SET state='ended',ended_at=COALESCE(ended_at,now()) WHERE conversation_id=%s AND expires_at<=now() AND state<>'ended'", (conversationId,))
    q("DELETE FROM signals WHERE conversation_id=%s AND created_at < now() - interval '10 minutes'", (conversationId,))
    rows = q('SELECT id,data,created_at,type,sender,receiver FROM signals WHERE conversation_id=%s AND receiver=%s ORDER BY created_at',(conversationId,user_id),fetch='all') or []
    return {'signals': [_normalize_signal_row(r) for r in rows]}

@router.delete('/signals/{signal_id}')
def delsig(signal_id: str, conversationId: str, user_id: str = Depends(authenticated_user)):
    require_conversation_participant(conversationId, user_id)
    row = q('SELECT receiver FROM signals WHERE id=%s AND conversation_id=%s', (signal_id, conversationId), fetch='one')
    if not row or row.get('receiver') != user_id:
        raise HTTPException(status_code=404, detail='Signal not found')
    q('DELETE FROM signals WHERE id=%s AND conversation_id=%s AND receiver=%s',(signal_id,conversationId,user_id))
    return {'ok':True}

@router.patch('/conversations/seen')
def seen(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('conversationId'),'conversationId')
    conversation_id = body['conversationId']
    reject_identity_mismatch(body.get('uid'), user_id)
    require_conversation_participant(conversation_id, user_id)
    q(
        'UPDATE messages SET delivered_to=array_append(delivered_to,%s), read_by=array_append(read_by,%s) WHERE thread_type=%s AND thread_id=%s AND receiver_id=%s AND NOT (%s = ANY(read_by))',
        (user_id, user_id, 'direct', conversation_id, user_id, user_id),
    )
    q("UPDATE conversations SET last_message_status='seen',updated_at=now() WHERE id=%s AND last_message_sender<>%s",(conversation_id,user_id))
    q("UPDATE conversations SET unread_by=jsonb_set(COALESCE(unread_by,'{}'::jsonb),%s,'0'::jsonb,true) WHERE id=%s",([user_id],conversation_id))
    return {'ok':True}

@router.patch('/conversations/meta')
def meta(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('conversationId'),'conversationId')
    require_conversation_participant(body['conversationId'], user_id)
    patch = body.get('patch') or {}
    if 'typing' in patch:
        q("UPDATE conversations SET typing=jsonb_set(COALESCE(typing,'{}'::jsonb),%s,to_jsonb(%s::boolean),true),updated_at=now() WHERE id=%s",
          ([user_id], bool(patch['typing'].get(user_id, False)) if isinstance(patch['typing'], dict) else bool(patch['typing']), body['conversationId']))
    if 'unreadBy' in patch:
        unread_value = patch['unreadBy'].get(user_id, 0) if isinstance(patch['unreadBy'], dict) else 0
        unread_value = 1 if bool(unread_value) else 0
        q("UPDATE conversations SET unread_by=jsonb_set(COALESCE(unread_by,'{}'::jsonb),%s,to_jsonb(%s::int),true),updated_at=now() WHERE id=%s",
          ([user_id], unread_value, body['conversationId']))
    return {'ok':True}

@router.post('/conversations/call-logs')
def addlog(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('conversationId'),'conversationId')
    conversation = require_conversation_participant(body['conversationId'], user_id)
    call_data = body.get('callData') or {}
    if not isinstance(call_data, dict) or len(str(call_data)) > 4096:
        raise HTTPException(status_code=400, detail='Invalid call log data')
    participants = conversation.get('participants') or []
    for key in ('callerId', 'receiverId'):
        value = call_data.get(key)
        if value is not None and value not in participants:
            raise HTTPException(status_code=400, detail='Call log identities must match conversation participants')
    if call_data.get('status') not in {None, 'completed', 'ended', 'cancelled', 'missed', 'failed'}:
        raise HTTPException(status_code=400, detail='Invalid call log status')
    duration = call_data.get('duration', 0)
    if not isinstance(duration, (int, float)) or isinstance(duration, bool) or duration < 0 or duration > 4 * 60 * 60:
        raise HTTPException(status_code=400, detail='Invalid call duration')
    q('INSERT INTO call_logs(conversation_id,data) VALUES (%s,%s)', (body['conversationId'], call_data))
    return {'ok':True}

@router.post('/conversations/messages')
def addmsg(body: dict, user_id: str = Depends(authenticated_user)):
    payload = body.get('message') or {}
    return send({'threadType': 'direct', 'threadId': body.get('conversationId'),
                 'actorUid': user_id, 'targetUid': payload.get('recipient_user_id'), 'payload': payload}, user_id)
@router.post('/conversations/signals')
def addsig(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('conversationId'),'conversationId')
    s=body.get('signal') or {}
    if s.get('type') not in ALLOWED_SIGNAL_TYPES:
        raise HTTPException(status_code=400, detail='Unsupported signal type')
    reject_identity_mismatch(s.get('from'), user_id, field='Signal sender')
    target = s.get('to')
    if not target or target == user_id:
        raise HTTPException(status_code=403, detail='Signal recipient is not a conversation participant')
    if len(str(s)) > 16384:
        raise HTTPException(status_code=413, detail='Signal payload too large')
    enforce_rate_limit(f'call-signals:{user_id}', limit=120, window_seconds=60,
                       detail='Call signalling rate limit exceeded')
    if s['type'] == 'offer':
        if body['conversationId'] != '_'.join(sorted([user_id, target])):
            raise HTTPException(status_code=400, detail='Invalid direct conversation identifier')
        target_user = q('SELECT phone_number FROM users WHERE uid=%s', (target,), fetch='one')
        if not target_user:
            raise HTTPException(status_code=404, detail='Call recipient not found')
        caller = q('SELECT phone_number FROM users WHERE uid=%s', (user_id,), fetch='one') or {}
        q('INSERT INTO conversations(id,participants,participant_phones) VALUES (%s,%s,%s) ON CONFLICT(id) DO NOTHING',
          (body['conversationId'], [user_id, target], [caller.get('phone_number') or '', target_user.get('phone_number') or '']))
    conv = require_conversation_participant(body['conversationId'], user_id)
    if target not in (conv.get('participants') or []):
        raise HTTPException(status_code=403, detail='Signal recipient is not a conversation participant')
    signal_type = s['type']
    if signal_type == 'offer':
        created = q("""INSERT INTO call_sessions(conversation_id,caller_id,receiver_id,state,expires_at)
                       VALUES (%s,%s,%s,'ringing',now()+interval '2 minutes')
                       ON CONFLICT(conversation_id) DO UPDATE SET caller_id=EXCLUDED.caller_id,
                         receiver_id=EXCLUDED.receiver_id,state='ringing',created_at=now(),
                         expires_at=EXCLUDED.expires_at,ended_at=NULL
                       WHERE call_sessions.state='ended' OR call_sessions.expires_at<=now()
                       RETURNING conversation_id""", (body['conversationId'], user_id, target), fetch='one')
        if not created:
            raise HTTPException(status_code=409, detail='A call is already active for this conversation')
        q('DELETE FROM signals WHERE conversation_id=%s', (body['conversationId'],))
    else:
        session = q('SELECT caller_id,receiver_id,state,expires_at>now() AS live FROM call_sessions WHERE conversation_id=%s',
                    (body['conversationId'],), fetch='one')
        if not session or not session.get('live') or session.get('state') == 'ended':
            raise HTTPException(status_code=409, detail='Call session is missing or expired')
        if {session['caller_id'], session['receiver_id']} != {user_id, target}:
            raise HTTPException(status_code=403, detail='Signal does not match the active call participants')
        if signal_type == 'answer':
            if session['receiver_id'] != user_id or session['state'] != 'ringing':
                raise HTTPException(status_code=409, detail='Only the invited participant can answer a ringing call')
            q("UPDATE call_sessions SET state='active',expires_at=now()+interval '4 hours' WHERE conversation_id=%s", (body['conversationId'],))
        elif signal_type in {'ice', 'candidate'}:
            if session['state'] not in {'ringing', 'active'}:
                raise HTTPException(status_code=409, detail='Call session is not accepting ICE candidates')
        elif signal_type == 'hangup':
            q("UPDATE call_sessions SET state='ended',ended_at=now(),expires_at=now() WHERE conversation_id=%s", (body['conversationId'],))
        else:
            raise HTTPException(status_code=409, detail='Unexpected call signal state')
    safe_signal = {**s, 'from': user_id, 'to': target}
    q('INSERT INTO signals(conversation_id,type,sender,receiver,data) VALUES (%s,%s,%s,%s,%s)',(body['conversationId'], s.get('type'), user_id, target, safe_signal))
    return {'ok':True}

@router.post('/conversations/clear')
def clear(body: dict, user_id: str = Depends(authenticated_user)):
    must(body.get('conversationId'),'conversationId')
    reject_identity_mismatch(body.get('uid'), user_id)
    require_conversation_participant(body['conversationId'], user_id)
    q('UPDATE messages SET deleted_for=array_append(deleted_for,%s) WHERE thread_type=%s AND thread_id=%s AND NOT (%s = ANY(deleted_for))',(user_id,'direct',body['conversationId'],user_id))
    return {'ok':True}
