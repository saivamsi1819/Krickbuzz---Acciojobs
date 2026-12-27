-- Krikbuzz Live — Stage 3 Schema: Predictions & Persistent Fan Chat
-- Safe to run once via transactional migration runner (server/db/migrate.ts).
-- Strictly additive; no destructive statements and no credentials.

CREATE TABLE IF NOT EXISTS predictions (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  -- 1-based cricket over number (1..format_overs). Maps to deliveries.over_number = over_number - 1.
  over_number INTEGER NOT NULL CHECK (over_number >= 1),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'won', 'lost', 'void')),
  actual_runs INTEGER NULL CHECK (actual_runs IS NULL OR actual_runs >= 0),
  actual_bucket TEXT NULL CHECK (actual_bucket IS NULL OR actual_bucket IN ('0-5', '6-10', '11+')),
  points_awarded INTEGER NOT NULL DEFAULT 0 CHECK (points_awarded IN (0, 10)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ NULL,
  CONSTRAINT uq_predictions_user_match_innings_over UNIQUE (user_id, match_id, innings, over_number),
  CONSTRAINT chk_predictions_settlement_consistency CHECK (
    (status = 'pending' AND settled_at IS NULL AND points_awarded = 0 AND actual_runs IS NULL AND actual_bucket IS NULL) OR
    (status = 'won' AND settled_at IS NOT NULL AND points_awarded = 10 AND actual_runs IS NOT NULL AND actual_bucket = bucket) OR
    (status = 'lost' AND settled_at IS NOT NULL AND points_awarded = 0 AND actual_runs IS NOT NULL AND actual_bucket IS NOT NULL AND actual_bucket <> bucket) OR
    (status = 'void' AND settled_at IS NOT NULL AND points_awarded = 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_predictions_match_innings_over_status
  ON predictions (match_id, innings, over_number, status);
CREATE INDEX IF NOT EXISTS idx_predictions_match_user
  ON predictions (match_id, user_id, innings, over_number);
CREATE INDEX IF NOT EXISTS idx_predictions_match_status_user
  ON predictions (match_id, status, user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL CHECK (char_length(btrim(user_name)) BETWEEN 1 AND 100),
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_id_desc
  ON chat_messages (match_id, id DESC);

-- Enable Row Level Security with deny-by-default (no permissive anon/public policies).
-- All application reads/writes go exclusively through the trusted Express backend.
ALTER TABLE predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
