# Project Plan — Krikbuzz Live

## Overview

Krikbuzz Live is a 3-day full-stack engineering project delivering a real-time cricket match centre over a single free public origin. All features must remain completely free to build, test, and deploy.

## Fixed Constraints

- No paid services, paid trials, credit cards, billing activation, or paid API usage.
- Modular monolith architecture (no microservices, no extra hosting providers).
- Mandatory **Redis Pub/Sub** via Render Key Value Free (`REDIS_URL`) for cross-instance WebSocket broadcasting (PostgreSQL remains authoritative).
- Backend is the sole source of truth for match state, scoring, predictions, chat, and AI.
- **At most one current demo match** exists at a time (unique ID prefixed with `DEMO_MATCH_ID`, starting at `seq = 0`); starting a new demo match explicitly deletes the previous demo match and its deliveries first.
- Simulator cadence: 1 delivery every 3 seconds while the server is active.
- Persist-before-broadcast guarantee: commit to PostgreSQL first, then publish to Redis Pub/Sub.
- Cold-start/restart recovery reuses the current demo match from PostgreSQL (even if completed) without resetting scores or emitting an overdue backlog.
- Supabase Free PostgreSQL accessed only from the backend via a connection pool.
- Gemini API free tier only (if available), with deterministic fallbacks.

## 3-Day Schedule & Stages

### Day 1 — Foundation, Database & Core Live Match

#### Stage 0: Foundation & Contracts (Completed)
- **Deliverables:**
  - Repository structure for modular monolith.
  - All 7 authoritative project documents.
  - Initial shared TypeScript contracts (`shared/constants.ts`, `shared/contracts.ts`).
  - Placeholder module boundaries for auth, simulator, match, predictions, chat, AI.
  - Express server skeleton with `GET /api/health` returning exactly `{"status":"ok"}`.
  - Native WebSocket skeleton at `/ws`.
  - Server-only env validation and lazy PostgreSQL pool (`pg`).
  - Minimal responsive React shell with Krikbuzz Live identity.
  - Build, dev, start, lint, and test scripts.
  - Automated smoke tests for `/api/health` and `/ws`.
- **Acceptance Criteria:** Met.

#### Stage 1: Backend, Authentication & Persistent Cricket Engine (Completed)
- **Deliverables:**
  - Idempotent versioned SQL migration (`001_initial_schema.sql`) and advisory-locked runner (`server/db/migrate.ts`).
  - RLS enabled (deny-by-default) on `schema_migrations`, `users`, `matches`, `deliveries`.
  - Auth: `POST /api/auth/signup` (forced `'fan'`), `POST /api/auth/login`, `bcryptjs`, HS256 JWT (`JWT_SECRET >= 32` chars), CLI-only `admin:promote`.
  - Pure cricket scoring engine (`server/services/match/scoring.ts`) and transactional repository (`server/services/match/repository.ts`).
  - Persistent single-timer `DemoMatchSimulator` (`server/services/simulator/`) with restart recovery and zero catch-up backlog.
  - Endpoints: `GET /api/health`, `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, admin-only `POST /api/matches/:id/simulate`.
- **Acceptance Criteria:** Met.

#### Stage 2: WebSocket Ball Fan-out, Replay, Single Demo Match & Mandatory Redis Pub/Sub (Implemented)
- **Deliverables:**
  - Cleaned up all legacy demo matches (`demo`, `demo-2`, `demo-3`) and `706` associated deliveries; enforces single-current-demo-match policy going forward.
  - Development-only `POST /api/dev/demo-match/reset` and **Start New Demo Match** button in `DevDiagnosticsPanel` (excluded in production).
  - Mandatory Redis Pub/Sub coordinator (`server/redis/pubsub.ts`) using `redis` (`node-redis`) with separate publisher/subscriber connections, `REDIS_URL` validation, dedup window, match isolation, and safe degraded status (`GET /api/realtime/status`).
  - Race-free WebSocket hub at `/ws?matchId=<id>&since=<seq>` with PostgreSQL replay buffering and `demo:reset` fan-out.
  - Mobile-first React live scoreboard and oldest-to-newest ball-by-ball feed UI.
- **Acceptance Criteria:**
  - Reconnecting clients recover missed deliveries from PostgreSQL without duplicates or gaps.
  - Production bundle excludes development diagnostics and reset controls.

### Day 2 — Community & Engagement

#### Stage 3: Predictions, Leaderboard & Fan Chat (Implemented)
- **Deliverables:**
  - Additive migration `002_stage3_predictions_chat.sql` (`predictions` and `chat_messages`, RLS enabled with zero public policies).
  - Over predictions (`0-5`, `6-10`, `11+`) using 1-based cricket over numbers mapped to 0-based `deliveries.over_number`, locked server-side before the first legal or illegal delivery, settled idempotently (+10 pts won / 0 lost or void).
  - Match-specific leaderboard computed directly from persisted settled predictions with standard competition ranking (`RANK()`) and deterministic tie-breaking.
  - Persistent fan chat with server-side validation, moderation, per-user sliding-window rate limiting (`429`), pagination, XSS-safe plain-text rendering, match-room-isolated WebSocket broadcasting, and Redis Pub/Sub coordination.
  - Responsive React panels: `AuthBar`, `PredictionsPanel`, `LeaderboardPanel`, `ChatPanel`.
- **Acceptance Criteria:**
  - Late or duplicate predictions are rejected server-side (`409`).
  - Prediction settlement is idempotent across restarts and avoids double-awarding.
  - Chat renders user content as plain text (XSS-safe).

### Day 3 — AI Layer, Hardening & Free Deployment

#### Stage 4: AI Commentary, Grounded Match Q&A & Redis Verification (Implemented)
- **Deliverables:**
  - Additive migration `003_stage4_ai_commentary.sql` (`delivery_commentary`, composite FK to `deliveries(match_id, seq)`, RLS enabled with zero public policies).
  - Backend AI service (`server/services/ai/`) using `@google/genai` Interactions API (`gemini-helium`, configurable via `GEMINI_MODEL`, `store: false`, `thinking_level: 'minimal'`, `8s` timeout) with deterministic fallbacks on missing key, timeout, error, or blank output.
  - Non-blocking post-commit commentary generation, idempotent persistence, Redis `commentary:added` Pub/Sub channel + match-room-isolated WebSocket delivery.
  - Authenticated, rate-limited (`5 / 30s`) Match Q&A (`POST /api/matches/:id/qa`) grounded strictly in match-isolated PostgreSQL state, with deterministic factual responders and prompt-injection delimiters (`<user_question>`).
  - UI updates: commentary display with honest `AI` vs `Fallback` badges in `BallFeed` and authenticated `MatchQaPanel`.
- **Verification Status:**
  - Automated AI, Q&A, fallback, isolation, and mocked Redis Pub/Sub tests added.
  - **AI Usage Optimization & Free-Tier Quota Protection:** Implemented hybrid commentary (instant deterministic on every delivery + selective non-blocking Gemini upgrade on key events), model routing (`gemini-3.5-flash-lite` for commentary, `gemini-helium` for Q&A — both verified live on free-tier key), compact prompts, state-fingerprinted Q&A caching, PostgreSQL-backed multi-instance budget manager (`004_ai_budget_and_usage.sql`, pending `npm run db:migrate` against live DB where `DATABASE_URL` is configured), and admin-only `GET /api/admin/ai/usage`.
  - Real Redis connectivity against the configured Render Internal URL (`redis://red-...:6379`) failed DNS lookup (`ENOTFOUND`) from the Google AI Studio runtime; live multi-instance Redis verification remains pending deployment inside Render's private network (or an externally reachable TLS `rediss://` URL).

## Priorities

1. **P0 (Mandatory):** Match integrity, persist-before-broadcast, restart recovery, exact `/api/health`, zero paid dependencies, secret hygiene.
2. **P1 (Core UX):** Live scoreboard, ball-by-ball feed, auth, predictions, leaderboard, fan chat.
3. **P2 (Enhanced):** Gemini free-tier commentary & grounded Q&A with deterministic fallbacks, storage retention automation.

## Key Milestones

- **M0 (End of Stage 0):** Verified skeleton, contracts, docs, health check, `/ws` handshake.
- **M1 (End of Day 1):** Continuously running persisted demo match visible live in the browser.
- **M2 (End of Day 2):** Authenticated users submitting predictions, climbing leaderboard, and chatting live.
- **M3 (End of Day 3):** AI commentary/Q&A with fallbacks, tested and deployed free on Render.
