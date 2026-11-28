-- Additive compatibility objects for databases created before migration
-- tracking was introduced. Keep every statement safe to rerun.
ALTER TABLE user_devices
  ADD COLUMN IF NOT EXISTS identity_sign_public_key_b64 TEXT;

CREATE TABLE IF NOT EXISTS e2ee_replay_index (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  thread_id TEXT NOT NULL,
  recipient_user_id TEXT NOT NULL,
  sender_user_id TEXT NOT NULL,
  msg_counter BIGINT NOT NULL,
  consumed_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(thread_id, recipient_user_id, sender_user_id, msg_counter)
);
