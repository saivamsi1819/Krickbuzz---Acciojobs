# Continuity — Krikbuzz Live

## Current Stage
- **Stage 4 — AI Ball-by-Ball Commentary, Grounded Match Q&A & Redis Verification** (Stage 4 features implemented; real Render Redis Internal URL unreachable from Google AI Studio).

## Completed Work
- **Legacy Demo Cleanup & Single Demo Lifecycle (Stage 2.1):** Transactionally deleted `["demo-3", "demo", "demo-2"]` and `706` deliveries; single-current-demo-match lifecycle and dev-only reset preserved.
- **Stage 3 Database & Features (`002_stage3_predictions_chat.sql`):** `predictions` and `chat_messages` applied idempotently; over predictions, settlement, leaderboard, and moderated rate-limited fan chat complete.
- **Stage 4 Database (`003_stage4_ai_commentary.sql`):** Applied idempotently to Supabase PostgreSQL (run 1 applied 1, run 2 skipped 3). Added `delivery_commentary` with composite FK `(match_id, seq) REFERENCES deliveries(match_id, seq) ON DELETE CASCADE`, unique `(match_id, seq)`, ascending index, and RLS enabled (`0` public policies across all 7 tables).
- **Stage 4 Backend:**
  - `server/services/ai/`: Gemini Interactions API client (`gemini-helium`, `GEMINI_MODEL`, `store: false`, `thinking_level: 'minimal'`, `8s` timeout), deterministic commentary & factual Q&A responders, prompt-injection-hardened prompts (`<user_question>`), per-user Q&A rate limiter (`5 / 30s`), match-isolated PG context repository, and idempotent commentary persistence.
  - `server/routes/ai.ts`: `GET /api/matches/:id/commentary?since=<seq>` (public) and `POST /api/matches/:id/qa` (authenticated, rate-limited).
  - Extended `server/redis/pubsub.ts` (`krikbuzz:match:commentary:*` + dedup + safe `lastErrorCode` / `diagnosticHint` on `/api/realtime/status`) and `server/ws/hub.ts` (`deliverCommentaryToLocalRoom`).
  - Wired non-blocking post-commit commentary generation and broadcasting into `server.ts`.
- **Stage 4 Frontend:** Extended `src/services/api.ts`, `src/hooks/useMatchStream.ts`, `src/components/BallFeed.tsx` (shows commentary with `AI` vs `Fallback` badges), added `src/components/MatchQaPanel.tsx` (quick chips, `/240` counter, honest source & `groundedSeq` badges), and integrated both into `src/pages/MatchCentrePage.tsx`.
- **Stage 4 Automated Tests:** Added `tests/ai.test.ts` covering commentary context, Gemini/fallback paths, persistence/dedup/ordering, Q&A grounding/isolation/validation/rate-limit/401/prompt-injection, and mocked Redis `commentary:added` Pub/Sub + WS room isolation.
- **AI Usage Optimization & Free-Tier Quota Protection:**
  - Audited completed T20 match (`demo-1798194411953-8636`, `seq: 249`): 14 wickets, 26 fours, 17 sixes, 1 milestone, 40 over ends, 2 innings ends, 11 extras. Pre-optimization sent **249** Gemini calls/match on `gemini-helium`.
  - Live-verified free-tier model routing: `gemini-3.5-flash-lite` (commentary, 10-token base overhead) and `gemini-helium` (Q&A, 47-token base overhead).
  - Implemented hybrid two-phase commentary (`server/services/ai/policy.ts`, `server.ts`, `server/redis/pubsub.ts` dedup key `comm:<matchId>:<seq>:<source>`), PostgreSQL-backed atomic budget manager (`server/services/ai/budget.ts`, `server/db/migrations/004_ai_budget_and_usage.sql`), compact prompts (`prompts.ts`), state-fingerprinted Q&A cache (`qaCache.ts`), admin-only `GET /api/admin/ai/usage` (`routes/ai.ts`), and dev+admin-only section in `DevDiagnosticsPanel.tsx`.
  - Added `tests/aiOptimization.test.ts` covering event policy, hybrid 0-call routine path, in-place upgrades, eventKey dedup, concurrent multi-instance budget locks, restart persistence, Q&A caching/invalidation, and `401`/`403`/`200` admin RBAC.
- **Gemini Model Fallback Router & Quota-Aware AI Resilience:**
  - Added `GEMINI_COMMENTARY_FALLBACK_MODELS`, `GEMINI_QA_FALLBACK_MODELS` (comma-separated, validated, deduplicated), and `AI_MAX_FALLBACK_ATTEMPTS` (default `2`, max `5`) in `server/config/env.ts` and `.env.example`, preserving all existing variables.
  - Added `server/services/ai/router.ts` (`buildModelCandidateSequence`, `executeWithModelFallback`), enhanced `classifyAiError()` with strict `retryable` gating, added additive migration `005_ai_fallback_router_metrics.sql`, extended `GET /api/admin/ai/usage` + dev-only `DevDiagnosticsPanel` with `byModel`, `fallbackAttempts`, `fallbackSucceeded`, and `failedAttempts`, and added `tests/aiFallbackRouter.test.ts`.

## Remaining Limitations / Blockers
- **Migrations `004_ai_budget_and_usage.sql` and `005_ai_fallback_router_metrics.sql` pending DB execution:** Created on disk with RLS enabled (`0` public policies), but `DATABASE_URL` is not injected into the standalone shell environment in AI Studio. Run `npm run db:migrate` in a DB-configured environment (e.g., Render shell or local `.env`) so `ai_request_log` (including `is_fallback` and `attempt_number`) and `ai_fallback_daily` exist in live PostgreSQL.
- **Real Render Redis connectivity is NOT verified live:** `REDIS_URL` is set in the server runtime, **but it points to a Render Internal URL (`redis://red-...:6379`, no domain dot, no password)**. From Google AI Studio (`IS_RENDER_ENV=false`), DNS fails with `ENOTFOUND`. Consequently, real `PING`/`PONG`, live Redis Pub/Sub, and two-instance broadcasting tests **cannot run from this runtime** until deployed inside Render's private network or switched to an externally reachable TLS `rediss://` URL. `/api/realtime/status` honestly reports `status: "error"`, `crossInstanceReady: false`, `degraded: true`, `lastErrorCode: "ENOTFOUND"`.
- No stage beyond Stage 4 has been started.

## Next Task
- Apply `004_ai_budget_and_usage.sql` and `005_ai_fallback_router_metrics.sql` via `npm run db:migrate` where `DATABASE_URL` is configured, then deploy to Render (inside Render's private network with the existing internal `REDIS_URL`, or configure an externally reachable `rediss://` URL) and perform live Redis `PING`/`PONG`, Pub/Sub, and two-instance verification so `/api/realtime/status` reports `status: "connected"` and `crossInstanceReady: true`.

## Instructions for Continuing
1. Read `docs/CONTINUITY.md`, `docs/API_CONTRACT.md`, and `docs/DATABASE.md`.
2. Never print or expose `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, or certificate contents.
3. Preserve strict PostgreSQL TLS (`rejectUnauthorized: true`) and never claim real Redis is verified until `/api/realtime/status` reports `status: "connected"` and `crossInstanceReady: true`.
