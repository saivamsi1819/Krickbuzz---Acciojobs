# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre built as a modular monolith over a single public origin. It will feature a continuously running server-driven demo match (`matchId: "demo"`), live scoreboard, ball-by-ball feed, authentication, predictions, leaderboard, fan chat, AI commentary, and grounded match Q&A.

The entire project is designed to be free to build, test, and deploy without paid services, credit cards, billing activation, or paid API usage.

## Architecture Summary

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4 (mobile-first responsive UI)
- **Backend:** Node.js 22, Express 4, TypeScript, native WebSockets (`ws`) at `/ws`
- **Database:** Supabase Free PostgreSQL accessed strictly from the backend via a `pg` connection pool
- **AI (Stage 4 Optimized):** Hybrid commentary (instant deterministic on every delivery + selective Gemini Flash-Lite `gemini-3.5-flash-lite` upgrade for key events) and grounded Match Q&A (zero-quota factual + cached Gemini Flash `gemini-helium`) behind a backend service abstraction with shared PostgreSQL budgets and deterministic fallbacks
- **Hosting:** Render Free Web Service serving both the built React app and the backend REST/WebSocket server from one origin

See the authoritative documentation in `docs/`:

- [Project Plan](docs/PROJECT_PLAN.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Design Decisions](docs/DESIGN_DECISIONS.md)
- [API Contract](docs/API_CONTRACT.md)
- [Database Plan](docs/DATABASE.md)
- [Continuity](docs/CONTINUITY.md)

## Prerequisites

- Node.js `>= 22`
- npm `>= 10`
- A free Supabase PostgreSQL connection string (`DATABASE_URL`) — required starting in Stage 1 for persistence; Stage 0 boots without a live database connection.
- A free-tier Gemini API key (`GEMINI_API_KEY`) — optional, used in Stage 4 with deterministic fallback when unset or quota-exhausted.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy the environment template:
   ```bash
   cp .env.example .env
   ```
3. Fill in server-only variables in `.env` as needed (never commit `.env` and never prefix secrets with `VITE_`).

## Environment Variables

| Variable | Required | Scope | Purpose |
| --- | --- | --- | --- |
| `PORT` | No (default `3000`) | Server | HTTP/WebSocket listen port |
| `NODE_ENV` | No (default `development`) | Server | `development`, `test`, or `production` |
| `APP_URL` | No | Server | Public origin URL for self-referential links |
| `DATABASE_URL` | Stage 1+ | Server only | Supabase Free PostgreSQL connection string |
| `DATABASE_SSL` | No (auto for non-local) | Server only | Set `true`, `false`, or `auto` |
| `DATABASE_SSL_CA` | Recommended (Supabase) | Server only | Inline PEM for `Supabase Root 2021 CA` (strict TLS) |
| `DATABASE_SSL_CA_PATH` | Optional | Server only | File path to CA certificate PEM |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | No (default `true`) | Server only | Explicit opt-in override only; keep `true` in production |
| `REDIS_URL` | **Mandatory** (production) | Server only | Redis / Render Key Value connection URL (`redis://` or `rediss://`) for cross-instance Pub/Sub |
| `JWT_SECRET` | Stage 1+ | Server only | Strong random secret (`>= 32` chars) for HS256 JWTs |
| `JWT_EXPIRES_IN` | No (default `24h`) | Server only | JWT token lifetime |
| `GEMINI_API_KEY` | Optional (Stage 4) | Server only | Gemini API free-tier key |
| `GEMINI_MODEL` | No (legacy fallback) | Server only | Backward-compatible fallback if feature-specific primary model vars are unset |
| `GEMINI_COMMENTARY_MODEL` | No (default `gemini-3.5-flash-lite`) | Server only | Single primary model ID for selective commentary upgrades |
| `GEMINI_COMMENTARY_FALLBACK_MODELS` | No (empty) | Server only | Comma-separated fallback model IDs for commentary (tried sequentially only on recoverable errors) |
| `GEMINI_QA_MODEL` | No (default `gemini-helium`) | Server only | Single primary model ID for open-ended Match Q&A |
| `GEMINI_QA_FALLBACK_MODELS` | No (empty) | Server only | Comma-separated fallback model IDs for Match Q&A (tried sequentially only on recoverable errors) |
| `AI_MAX_FALLBACK_ATTEMPTS` | No (default `2`, max `5`) | Server only | Max sequential fallback model attempts per request after primary failure |
| `AI_COMMENTARY_ENABLED` | No (default `true`) | Server only | Master toggle for Gemini commentary upgrades (`false` = deterministic fallback only) |
| `AI_OVER_SUMMARIES_ENABLED` | No (default `false`) | Server only | Optional toggle for end-of-over Gemini commentary upgrades |
| `AI_MAX_COMMENTARY_PER_MATCH` | No (default `30`) | Server only | Hard per-match Gemini commentary request cap |
| `AI_MAX_QA_PER_MATCH` | No (default `15`) | Server only | Hard per-match Gemini Q&A request cap |
| `AI_MAX_DAILY_REQUESTS` | No (default `150`) | Server only | Global daily Gemini request cap across all backend instances (includes fallback attempts) |
| `AI_MAX_DAILY_COMMENTARY_REQUESTS` | No (default `100`) | Server only | Daily Gemini commentary request cap (includes fallback attempts) |
| `AI_MAX_DAILY_QA_REQUESTS` | No (default `50`) | Server only | Daily Gemini Q&A request cap (includes fallback attempts) |
| `AI_MIN_INTERVAL_MS` | No (default `10000`) | Server only | Minimum interval between standard-priority Gemini commentary upgrades (high-priority events bypass) |
| `AI_COMMENTARY_MAX_OUTPUT_TOKENS` | No (default `96`) | Server only | Output token cap for commentary upgrades |
| `AI_QA_MAX_OUTPUT_TOKENS` | No (default `256`) | Server only | Output token cap for Match Q&A responses |
| `DEMO_MATCH_ID` | No (default `demo`) | Server | Demo match ID prefix |

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start Express + WebSocket + Redis Pub/Sub + Simulator with Vite dev middleware on port 3000 |
| `npm run build` | Build the React frontend into `dist/` |
| `npm start` | Start the Node.js server serving `dist/`, `/api/*`, and `/ws` |
| `npm run db:migrate` | Apply versioned transactional SQL migrations to PostgreSQL |
| `npm run admin:promote -- <email>` | CLI-only: promote an existing registered user to `admin` |
| `npm test` | Run automated tests (`node:test` via `tsx`) |
| `npm run lint` | Type-check the codebase with `tsc --noEmit` |
| `npm run clean` | Remove build artifacts (`dist/`) |

## Project Structure

```
server.ts                  # HTTP + Express + WebSocket + Redis entry point
server/
  app.ts                   # Express app factory
  config/env.ts            # Server-only environment validation (DB, JWT, REDIS_URL)
  db/pool.ts               # PostgreSQL connection pool (lazy)
  db/migrations/           # SQL migrations
  redis/pubsub.ts          # Mandatory Redis Pub/Sub coordinator (pub + sub clients)
  middleware/errorHandler.ts
  routes/                  # Express routers (health, auth, matches, realtime status, dev reset)
  ws/hub.ts                # Native WebSocket server at /ws with race-free PG replay
  auth/                    # Auth & authorization boundary
  services/
    simulator/             # Single-timer cricket simulator
    match/                 # Match state, scoring engine, single-demo lifecycle repository
    predictions/           # Over predictions, settlement & leaderboard (Stage 3)
    chat/                  # Moderated, rate-limited persistent fan chat (Stage 3)
    ai/                    # AI commentary & Q&A boundary (Stage 4)
shared/
  constants.ts             # Shared non-secret constants & Redis channel prefixes
  contracts.ts             # Shared TypeScript contracts
src/                       # React + Vite frontend
tests/                     # Automated unit/integration tests
docs/                      # Authoritative project documentation
```

## Stage 2–4 Endpoints & Real-Time Stream

- `GET /api/health` → returns exact `{"status":"ok"}`
- `GET /api/realtime/status` → safe, credential-free Redis Pub/Sub connection status (`degraded` / `crossInstanceReady` plus safe `lastErrorCode` / `diagnosticHint`)
- `GET /api/matches` → returns unrelated matches plus at most **one** current demo match
- `GET /api/matches/:id/balls?since=<seq>` → returns deliveries strictly after `seq` in ascending order
- `POST /api/matches/:id/simulate` → admin-only manual delivery trigger
- `GET /api/matches/:id/predictions/me` → authenticated user's predictions for the match
- `POST /api/matches/:id/predictions` → authenticated over prediction (`0-5`, `6-10`, `11+`), locked server-side before over starts
- `GET /api/matches/:id/leaderboard?limit=<1..100>&offset=<0..>` → match-specific persisted standings with competition tie ranking
- `GET /api/matches/:id/chat?beforeId=<n>&limit=<1..100>` → persisted fan chat history (oldest to newest)
- `POST /api/matches/:id/chat` → authenticated, moderated, rate-limited persistent fan chat message
- `GET /api/matches/:id/commentary?since=<seq>` → persisted ball-by-ball commentary (ascending by `seq`) tagged with `source: "gemini" | "fallback"`
- `POST /api/matches/:id/qa` → authenticated, rate-limited Match Q&A grounded strictly in persisted match data (zero-quota deterministic factual lookup + state-fingerprinted cache + budgeted Gemini free tier for open-ended questions)
- `GET /api/admin/ai/usage?matchId=<id>` → admin-only app-tracked AI budget/usage/token counters (never exposes keys or prompts; not Google's official quota)
- `POST /api/dev/demo-match/reset` → **development-only** (`404` in production); replaces previous demo match + deliveries transactionally with a fresh demo match at `seq = 0`
- `WS /ws?matchId=<id>&since=<seq>` → live delivery, `chat:message`, `prediction:settled`, and `commentary:added` stream backed by Redis Pub/Sub and PostgreSQL race-free replay

## Local Development with Redis

Redis is mandatory for cross-instance Pub/Sub coordination. Set `REDIS_URL` to a real Redis-compatible instance (e.g., local `redis://127.0.0.1:6379` or Render Key Value Free external URL). If `REDIS_URL` is unset in development, the server logs a clear setup error and reports `status: "missing_config"` / `degraded: true` rather than claiming cross-instance broadcasting works. In production (`NODE_ENV=production`), startup requires `REDIS_URL`.

## Manual Browser Verification (Stage 2)

1. Open the app preview while the dev server is running and confirm exactly **one** current demo match is shown.
2. In **Development Diagnostics** (hidden in production), check `WS State`, `Redis`, `Multi-Inst`, and `Last Seq`.
3. Click **Disconnect WebSocket**, wait ~10 seconds for 2–3 deliveries, then click **Reconnect & Recover** and confirm zero duplicates.
4. Click **Start New Demo Match** → **Confirm** to verify the old demo match is replaced, the UI switches to the new match ID starting at `seq = 0`, and the scoreboard/feed reset cleanly.

## Deployment (Render Free Web Service)

1. Create a free Render Web Service connected to this repository.
2. Build command: `npm install && npm run build`
3. Start command: `npm start`
4. Configure environment variables (`NODE_ENV=production`, `DATABASE_URL`, optional `GEMINI_API_KEY`, `APP_URL`) in the Render dashboard.
5. Configure Health Check Path as `/api/health`.
6. Do not configure paid instances, Redis add-ons, or separate frontend/backend services.
