# Project Plan — Krikbuzz Live

## Overview

Krikbuzz Live is a 3-day full-stack engineering project delivering a real-time cricket match centre over a single free public origin. All features must remain completely free to build, test, and deploy.

## Fixed Constraints

- No paid services, paid trials, credit cards, billing activation, or paid API usage.
- Modular monolith architecture (no microservices, no Redis, no extra hosting providers).
- Backend is the sole source of truth for match state, scoring, predictions, chat, and AI.
- Match ID is `"demo"`.
- Simulator cadence: 1 delivery every 3 seconds while the server is active.
- Persist-before-broadcast guarantee for every delivery.
- Cold-start/restart recovery resumes from PostgreSQL sequence without resetting scores or emitting an overdue backlog.
- Supabase Free PostgreSQL accessed only from the backend via a connection pool.
- Gemini API free tier only (if available), with deterministic fallbacks.

## 3-Day Schedule & Stages

### Day 1 — Foundation, Database & Core Live Match

#### Stage 0: Foundation & Contracts (Current)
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
- **Acceptance Criteria:**
  - `npm run build` succeeds.
  - `npm run lint` succeeds.
  - `GET /api/health` returns HTTP 200 with exact body `{"status":"ok"}`.
  - Frontend shell loads cleanly on desktop and mobile viewports.
  - WebSocket client connects to `/ws` and receives `system:connected`.
  - No secrets in source control or frontend code.

#### Stage 1: Database Schema & Migrations
- **Deliverables:**
  - Idempotent SQL migrations under `server/db/migrations/` matching `docs/DATABASE.md`.
  - Migration runner script callable via CLI.
  - Health/readiness database connectivity check (separate from `/api/health` exact contract if needed — see `API_CONTRACT.md`).
  - Seed logic for `matchId = "demo"`.
- **Acceptance Criteria:**
  - Fresh Supabase Free PostgreSQL instance migrates cleanly and idempotently.
  - Match `"demo"` row exists with sequence `0`.

#### Stage 2: Cricket Simulator, Match State & Live Feed
- **Deliverables:**
  - Deterministic/seeded cricket delivery simulator running every 3 seconds when active.
  - Pure score/over/wicket/innings calculation module (`server/services/match/`).
  - Transactional persist-before-broadcast pipeline for each delivery.
  - Startup recovery from PostgreSQL: reads latest `sequence` and snapshot, resumes normally with no backlog replay.
  - REST endpoints: `GET /api/match/demo`, `GET /api/match/demo/balls`.
  - WebSocket broadcasts for `match:snapshot` and `ball:recorded`.
  - Live scoreboard and ball-by-ball feed UI (mobile-first, tabular numerals, reconnect resync).
- **Acceptance Criteria:**
  - Restarting the server preserves score, wickets, overs, and sequence number.
  - Reconnecting clients resync cleanly without duplicate balls.
  - Unit tests cover over rollover, extras, wickets, innings transition, and match completion/reset rules.

### Day 2 — Auth, Community & Engagement

#### Stage 3: Authentication & Authorization
- **Deliverables:**
  - Registration, login, logout, and current-user endpoints.
  - Password hashing using Node `crypto.scrypt` with per-user random salt.
  - Server-verified session tokens (exact transport strategy documented in `DESIGN_DECISIONS.md` and `API_CONTRACT.md`).
  - Auth middleware protecting mutation routes (predictions, chat, AI Q&A if rate-limited per user).
  - Sign-in/sign-up UI with inline validation.
- **Acceptance Criteria:**
  - Passwords are never stored or logged in plaintext.
  - Protected routes reject unauthenticated requests with `401`.
  - Expired or revoked sessions are rejected.

#### Stage 4: Predictions, Leaderboard & Fan Chat
- **Deliverables:**
  - Per-over or per-ball outcome predictions with server-side window validation and settlement after persisted deliveries.
  - Leaderboard aggregation query with pagination and tie-breaking.
  - Fan chat persisted to PostgreSQL and broadcast over `/ws` with input validation, safe text rendering, and rate limiting.
  - UI panels for predictions, leaderboard, and live fan chat.
- **Acceptance Criteria:**
  - Late or duplicate predictions are rejected server-side.
  - Prediction settlement is idempotent across restarts.
  - Chat renders user content as plain text (XSS-safe).

### Day 3 — AI Layer, Hardening & Free Deployment

#### Stage 5: AI Commentary & Grounded Match Q&A
- **Deliverables:**
  - Backend AI service abstraction using Gemini API free tier (`@google/genai`) when `GEMINI_API_KEY` is configured.
  - Deterministic template/rule-based fallback for commentary and grounded Q&A when key is missing, disabled, or quota-exhausted.
  - Strict grounding against persisted match state and recent deliveries (no fabricated scores).
  - Optional commentary attachment and `POST /api/match/demo/qa` endpoint.
- **Acceptance Criteria:**
  - App functions identically with no `GEMINI_API_KEY` set (using deterministic fallbacks).
  - AI Q&A never invents player stats or events outside the persisted match record.

#### Stage 6: Polish, Testing, Retention & Render Deployment
- **Deliverables:**
  - Retention cleanup job/helper respecting Supabase Free 500 MB limits.
  - Comprehensive unit & integration test pass.
  - Render Free Web Service deployment verification (single origin REST + WS).
  - Final documentation sync (`CONTINUITY.md`, `README.md`).
- **Acceptance Criteria:**
  - Production build serves SPA, REST API, and `/ws` from one Render Free service.
  - Health check passes continuously on `/api/health`.
  - Mobile and desktop UI verified with zero console errors or overflow.

## Priorities

1. **P0 (Mandatory):** Match integrity, persist-before-broadcast, restart recovery, exact `/api/health`, zero paid dependencies, secret hygiene.
2. **P1 (Core UX):** Live scoreboard, ball-by-ball feed, auth, predictions, leaderboard, fan chat.
3. **P2 (Enhanced):** Gemini free-tier commentary & grounded Q&A with deterministic fallbacks, storage retention automation.

## Key Milestones

- **M0 (End of Stage 0):** Verified skeleton, contracts, docs, health check, `/ws` handshake.
- **M1 (End of Day 1):** Continuously running persisted demo match visible live in the browser.
- **M2 (End of Day 2):** Authenticated users submitting predictions, climbing leaderboard, and chatting live.
- **M3 (End of Day 3):** AI commentary/Q&A with fallbacks, tested and deployed free on Render.
