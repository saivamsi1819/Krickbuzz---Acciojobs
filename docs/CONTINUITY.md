# Continuity — Krikbuzz Live

## Current Stage
- **Stage 0 — Foundation & Contracts** (completed, pending external DB/Render credentials for later stages).

## Completed Work
- Established modular monolith directory layout (`server/`, `shared/`, `src/`, `tests/`, `docs/`).
- Installed `ws`, `@types/ws`, `pg`, `@types/pg`.
- Created all 7 authoritative docs (`README.md` + 6 files under `docs/`).
- Created shared constants (`MATCH_ID = "demo"`, `DELIVERY_INTERVAL_MS = 3000`) and initial TypeScript contracts (`shared/contracts.ts`).
- Created placeholder module boundaries for `auth`, `simulator`, `match`, `predictions`, `chat`, and `ai`.
- Implemented Express app factory (`server/app.ts`) with exact `GET /api/health` → `{"status":"ok"}`.
- Implemented native WebSocket hub skeleton at `/ws` (`server/ws/hub.ts`) with welcome frame and ping/pong.
- Implemented server-only env config (`server/config/env.ts`) and lazy PostgreSQL pool (`server/db/pool.ts`).
- Built minimal responsive React shell (`src/App.tsx`, `src/components/AppShell.tsx`, `src/pages/MatchCentreShell.tsx`).
- Added automated smoke tests (`tests/health.test.ts`, `tests/ws.test.ts`).
- Updated `package.json` scripts (`dev`, `build`, `start`, `test`, `lint`, `clean`), `.env.example`, and `.gitignore`.

## Current Working State
- Single-origin server (`server.ts`) serves React SPA, `/api/health`, and `/ws` on port `3000`.
- Builds cleanly with Vite, type-checks cleanly with `tsc --noEmit`, and runs tests cleanly.
- No simulator, auth, predictions, chat, AI logic, or DB migrations are implemented yet (by Stage 0 design).

## Unresolved Issues / Blockers
- Live Supabase Free PostgreSQL connection (`DATABASE_URL`) is not provisioned in this sandbox yet — pool connectivity will be verified once credentials are supplied in Stage 1.
- Render Free deployment will be configured in Stage 6.

## Next Task
- **Stage 1: Database Schema & Migrations**
  - Create idempotent SQL migrations under `server/db/migrations/` matching `docs/DATABASE.md`.
  - Add migration runner script and seed `"demo"` match row.
  - Test against Supabase Free PostgreSQL.

## Instructions for Continuing in a New Conversation
1. Read `docs/CONTINUITY.md` first, then only the docs relevant to the active stage (`DATABASE.md`, `API_CONTRACT.md`, `DESIGN_DECISIONS.md`).
2. Do not contradict decisions in `docs/DESIGN_DECISIONS.md` without recording the update there first.
3. Do not rewrite untouched docs or modify working Stage 0 health/WS/shell behavior unnecessarily.
4. Keep `DATABASE_URL` and `GEMINI_API_KEY` strictly server-side (never `VITE_*`).
5. Keep everything 100% free tier with zero paid services or Redis.
