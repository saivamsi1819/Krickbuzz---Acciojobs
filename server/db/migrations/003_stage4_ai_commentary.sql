-- Krikbuzz Live — Stage 4 Schema: AI Ball-by-Ball Commentary
-- Safe to run once via transactional migration runner (server/db/migrate.ts).
-- Strictly additive; no destructive statements and no credentials.

CREATE TABLE IF NOT EXISTS delivery_commentary (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL CHECK (seq >= 1),
  commentary TEXT NOT NULL CHECK (char_length(btrim(commentary)) BETWEEN 1 AND 500),
  source TEXT NOT NULL CHECK (source IN ('gemini', 'fallback')),
  model TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_delivery_commentary_match_seq UNIQUE (match_id, seq),
  CONSTRAINT fk_delivery_commentary_delivery
    FOREIGN KEY (match_id, seq) REFERENCES deliveries(match_id, seq) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_delivery_commentary_match_seq_asc
  ON delivery_commentary (match_id, seq ASC);

-- Enable Row Level Security with deny-by-default (no permissive anon/public policies).
-- All application reads/writes go exclusively through the trusted Express backend.
ALTER TABLE delivery_commentary ENABLE ROW LEVEL SECURITY;
