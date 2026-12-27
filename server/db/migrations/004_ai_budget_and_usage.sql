-- Krikbuzz Live — Stage 4 AI Optimization Schema: Multi-Instance Budget & Usage Tracking
-- Strictly additive; no destructive statements and no credentials.

CREATE TABLE IF NOT EXISTS ai_request_log (
  id BIGSERIAL PRIMARY KEY,
  usage_date DATE NOT NULL,
  match_id TEXT NULL REFERENCES matches(id) ON DELETE SET NULL,
  feature TEXT NOT NULL CHECK (feature IN ('commentary', 'qa')),
  event_key TEXT NULL,
  event_type TEXT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reserved', 'succeeded', 'failed', 'timeout', 'quota_error')),
  input_tokens INTEGER NULL CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens INTEGER NULL CHECK (output_tokens IS NULL OR output_tokens >= 0),
  thought_tokens INTEGER NULL CHECK (thought_tokens IS NULL OR thought_tokens >= 0),
  latency_ms INTEGER NULL CHECK (latency_ms IS NULL OR latency_ms >= 0),
  error_code TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_request_log_event_key
  ON ai_request_log (event_key)
  WHERE event_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_request_log_date_feature_status
  ON ai_request_log (usage_date, feature, status);

CREATE INDEX IF NOT EXISTS idx_ai_request_log_match_feature_status
  ON ai_request_log (match_id, feature, status);

CREATE TABLE IF NOT EXISTS ai_fallback_daily (
  usage_date DATE NOT NULL,
  feature TEXT NOT NULL CHECK (feature IN ('commentary', 'qa')),
  match_id TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL CHECK (
    reason IN (
      'routine_delivery',
      'budget_exhausted',
      'disabled',
      'rate_interval',
      'ai_error',
      'ai_timeout',
      'quota_error',
      'missing_key',
      'deterministic_qa',
      'qa_cache_hit',
      'ai_unavailable_qa'
    )
  ),
  count BIGINT NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (usage_date, feature, match_id, reason)
);

-- Enable Row Level Security with deny-by-default (zero permissive anon/public policies).
-- All reads/writes go exclusively through the trusted Express backend.
ALTER TABLE ai_request_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_fallback_daily ENABLE ROW LEVEL SECURITY;
