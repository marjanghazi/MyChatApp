-- Legacy owner-scoped attachment paths have no implicit recipient access.
-- A sender may explicitly bind a preserved file to a message; each later read
-- rechecks current membership for that exact message's thread.
CREATE TABLE IF NOT EXISTS private_media_bindings (
  storage_path TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS private_media_bindings_message_id_idx
  ON private_media_bindings(message_id);
