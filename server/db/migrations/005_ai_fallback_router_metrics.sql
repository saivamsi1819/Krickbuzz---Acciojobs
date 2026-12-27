-- Krikbuzz Live — Gemini Fallback Router Usage Metrics
-- Strictly additive; preserves 004_ai_budget_and_usage.sql tables and RLS policies.

ALTER TABLE ai_request_log
  ADD COLUMN IF NOT EXISTS is_fallback BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS attempt_number SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_number >= 0);

CREATE INDEX IF NOT EXISTS idx_ai_request_log_date_model
  ON ai_request_log (usage_date, model, status);

CREATE INDEX IF NOT EXISTS idx_ai_request_log_date_fallback
  ON ai_request_log (usage_date, is_fallback, status);
