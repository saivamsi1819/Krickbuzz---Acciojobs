# Krikbuzz Live

A full-stack, real-time cricket match centre featuring automated match simulation, WebSocket ball-by-ball streaming, Redis Pub/Sub cross-instance fanout, over-by-over fan predictions, match chat, and budget-controlled AI commentary and Match Q&A.

---

## Table of Contents

- [Project Overview](#project-overview)
- [Features](#features)
- [Technology Stack](#technology-stack)
- [System Requirements](#system-requirements)
- [Environment Configuration](#environment-configuration)
- [Installation and Local Development](#installation-and-local-development)
- [API Overview](#api-overview)
- [Testing](#testing)
- [Deployment](#deployment)
- [Project Structure](#project-structure)
- [Future Improvements](#future-improvements)

---

## Project Overview

**Krikbuzz Live** is a single-service, full-stack web application designed to deliver a live cricket viewing and interactive fan experience:

- **Single-Origin Production Architecture:** An Express + Node.js HTTP server serves REST APIs under `/api`, upgrades WebSocket connections on `/ws`, and serves the compiled React + Vite production bundle from `dist/`.
- **Continuous Live Action:** A built-in deterministic cricket match simulator runs a 10-over-per-side match loop, persists deliveries to PostgreSQL, settles fan predictions on over boundaries, and automatically rotates into a fresh fixture once a match completes.
- **Resilient AI Integration:** Google Gemini powers selective commentary upgrades and cricket Match Q&A through a multi-model fallback router with strict daily/per-match database budgets and deterministic fallbacks so core match features never break on API outages or quota exhaustion.

---

## Features

- **Real-Time Cricket Scores:** Live match header and full batting/bowling scorecard (`src/services/scorecard.ts`) with runs, wickets, overs, current run rate (CRR), required run rate (RRR), chase targets, active batters, current bowler, and a dual-innings score trajectory chart (`src/services/trajectory.ts`).
- **Ball-by-Ball Match Updates:** Ordered `seq`-indexed delivery feed with boundary, six, extra (`wide`, `no_ball`, `bye`, `leg_bye`), and wicket summaries delivered in real time over WebSockets with sequence-based reconnect replay.
- **Automated Demo Match Simulator:** Weighted probabilistic cricket delivery generator (`DemoMatchSimulator`) running on a 4-second cadence (`4000 ms`) across two 10-over innings with realistic batter/bowler rotation, extras, wickets, target chasing, and match completion.
- **Automatic Demo Match Rotation:** When the active demo match reaches `completed`, the server creates and starts a new demo match from a 6-fixture pool (`DEMO_FIXTURES`), broadcasts a `demo:rotated` event, and updates connected clients without overwriting completed match records.
- **Demo Match History & Retention:** Preserves **1 active demo match** and at most the **2 most recently completed demo matches** in PostgreSQL (and returns them in `GET /api/matches`), pruning older demo matches and their dependent records under an advisory transaction lock while leaving any non-demo matches untouched.
- **AI-Powered Ball-by-Ball Commentary:** Two-phase commentary pipeline that immediately stores and broadcasts deterministic commentary for every delivery, then selectively upgrades high-signal events (wickets, milestones, fours, sixes, innings breaks, match results, and optional over summaries) via Gemini.
- **Cricket-Focused AI Match Q&A:** Interactive assistant in the match centre (`MatchQaPanel`) that classifies user questions into five categories (`GREETING`, `OUT_OF_SCOPE`, `MATCH_FACTUAL`, `CRICKET_GENERAL`, `MATCH_ANALYSIS`), isolates user text against prompt injection, caches state-fingerprinted answers, and enforces per-user rate limits.
- **Deterministic Responses & Gemini Fallback:** Multi-model fallback router (`gemini-3.5-flash-lite` -> `gemini-3.1-flash-lite` -> `gemini-flash-lite-latest` by default for Q&A), model-level failure cooldowns, PostgreSQL advisory-locked budget quotas, and deterministic cricket answers when AI budgets are exhausted or Gemini is unavailable.
- **User Authentication & Authorization:** Email/password signup and login backed by `bcryptjs` password hashing and HS256 JWT tokens (`jsonwebtoken`), supporting `fan` and `admin` roles plus a CLI admin promotion script (`npm run admin:promote`).
- **Match Predictions:** Authenticated fans predict the run bucket (`0-5`, `6-10`, `11+`) for upcoming overs; completed overs automatically settle predictions and award `10` points for correct picks.
- **Leaderboards:** Per-match fan leaderboard ranked by total points awarded, number of settled predictions, wins, and earliest submission time.
- **Fan Chat:** Live match chat with message persistence, profanity/length moderation (up to 300 characters), and sliding-window per-user rate limiting.
- **WebSocket-Based Live Updates:** Native `ws` WebSocket hub at `/ws` supporting `match:snapshot`, `ball`, `commentary:added`, `prediction:settled`, `chat:message`, `demo:reset`, `demo:rotated`, `replay:complete`, and 30-second heartbeats.
- **Redis Pub/Sub for Cross-Instance Communication:** Dedicated publisher and subscriber `node-redis` clients broadcasting match, chat, prediction, commentary, and demo lifecycle events across server instances, with message deduplication and graceful local-only fallback when Redis is unavailable in development.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8 (`@vitejs/plugin-react`), Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React (`lucide-react`) |
| **Backend** | Node.js 22+, Express 4, `ws` (WebSockets), `bcryptjs`, `jsonwebtoken`, `dotenv`, `tsx` (dev/CLI TypeScript runner) |
| **Database** | PostgreSQL (Supabase-compatible via `pg`), versioned SQL migrations (`server/db/migrations/001`–`005`), PostgreSQL advisory locks, Row-Level Security (RLS) enabled |
| **Real-Time Communication** | Native WebSockets (`/ws`) + Redis Pub/Sub (`redis` v6 / `node-redis`) |
| **AI Integration** | Google Gemini API via `@google/genai` (`ai.interactions.create`), custom fallback router, PostgreSQL usage/fallback tracking |
| **Deployment & Infrastructure** | Render Web Service (single Node.js process), Supabase PostgreSQL, Redis, `npm` (`package-lock.json` with Linux optional native bindings) |

---

## System Requirements

- **Node.js:** `22.x` or newer (required in production because `npm start` executes `NODE_ENV=production node server.ts` using Node's native TypeScript type-stripping; `@types/node` `^22.14.0`).
- **npm:** `10.x` or newer, with optional dependencies enabled (`--include=optional`) for native Tailwind Oxide, Lightning CSS, and Rolldown bindings.
- **PostgreSQL:** PostgreSQL 15+ (e.g., Supabase PostgreSQL) accessible via `DATABASE_URL`.
- **Redis:** Redis 6+ accessible via `REDIS_URL`. Mandatory when `NODE_ENV=production`; optional in local development (falls back to single-instance in-memory WebSocket broadcast).
- **Google Gemini API Key (Optional):** Required only for live AI commentary upgrades and Gemini-backed Q&A; deterministic commentary and fallbacks work without a key.

---

## Environment Configuration

Copy `.env.example` to `.env` for local development, or configure the variables in your hosting platform's environment settings. **Never commit `.env` or secret values to source control.**

### Core Server, Database, Redis & Auth

| Variable | Required | Default | Where Configured | Purpose |
| --- | --- | --- | --- | --- |
| `PORT` | No | `3000` | `.env` / Render | HTTP and WebSocket server listening port (`0.0.0.0`). |
| `NODE_ENV` | No | `development` | `.env` / `npm start` | Controls Vite middleware (`development`) vs static `dist/` serving and mandatory Redis check (`production`). |
| `APP_URL` | No | `http://localhost:3000` | `.env` / Render | Base application URL reserved in environment config (`.env.example`). |
| `DATABASE_URL` | **Yes** | — | `.env` / Render | PostgreSQL connection string (e.g., Supabase pooler or direct URI). |
| `DATABASE_SSL` | No | `auto` | `.env` / Render | SSL mode (`auto`, `true`, `false`). `auto` enables TLS for non-local hostnames. |
| `DATABASE_SSL_CA` | No | — | Render | Inline PEM CA certificate for PostgreSQL TLS verification. |
| `DATABASE_SSL_CA_PATH` | No | — | `.env` / Render | File path to a PEM CA certificate for PostgreSQL TLS verification. |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | No | `true` | `.env` / Render | Set to `false` only if using a self-signed certificate without a CA bundle. |
| `REDIS_URL` | **Yes in prod** | — | `.env` / Render | Redis connection URL. Enforced at startup when `NODE_ENV=production`. |
| `JWT_SECRET` | **Yes (for auth)** | — | `.env` / Render | HS256 signing secret for auth JWTs (minimum 32 characters). |
| `JWT_EXPIRES_IN` | No | `24h` | `.env` / Render | JWT expiration duration passed to `jsonwebtoken`. |
| `DEMO_MATCH_ID` | No | `demo` | `.env` / Render | Base prefix ID used to identify, restore, and rotate demo matches. |

### AI & Gemini Configuration

| Variable | Required | Default | Where Configured | Purpose |
| --- | --- | --- | --- | --- |
| `GEMINI_API_KEY` | No | — | `.env` / Render | Server-side Google Gemini API key. Never exposed to the browser. |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | `.env` / Render | Legacy fallback model identifier if feature-specific model vars are omitted. |
| `GEMINI_COMMENTARY_MODEL` | No | `gemini-3.5-flash-lite` | `.env` / Render | Primary Gemini model used for ball-by-ball commentary upgrades. |
| `GEMINI_COMMENTARY_FALLBACK_MODELS` | No | *(empty)* | `.env` / Render | Comma-separated fallback models for commentary upgrades. |
| `GEMINI_QA_MODEL` | No | `gemini-3.5-flash-lite` | `.env` / Render | Primary Gemini model used for Match Q&A. |
| `GEMINI_QA_FALLBACK_MODELS` | No | `gemini-3.1-flash-lite,gemini-flash-lite-latest` | `.env` / Render | Comma-separated ordered fallback models for Match Q&A. |
| `AI_COMMENTARY_ENABLED` | No | `true` | `.env` / Render | Master switch for Gemini commentary generation (`true`/`false`). |
| `AI_OVER_SUMMARIES_ENABLED` | No | `false` | `.env` / Render | Enables AI commentary generation at the end of non-milestone overs. |
| `AI_MAX_COMMENTARY_PER_MATCH` | No | `30` | `.env` / Render | Maximum Gemini commentary calls allowed per match. |
| `AI_MAX_QA_PER_MATCH` | No | `15` | `.env` / Render | Maximum Gemini Q&A calls allowed per match. |
| `AI_MAX_DAILY_REQUESTS` | No | `400` | `.env` / Render | Global daily Gemini API request budget across all features. |
| `AI_MAX_DAILY_COMMENTARY_REQUESTS` | No | `100` | `.env` / Render | Daily Gemini request sub-budget for commentary. |
| `AI_MAX_DAILY_QA_REQUESTS` | No | `200` | `.env` / Render | Daily Gemini request sub-budget for Match Q&A. |
| `AI_MIN_INTERVAL_MS` | No | `10000` | `.env` / Render | Minimum milliseconds between standard-priority Gemini commentary calls. |
| `AI_COMMENTARY_MAX_OUTPUT_TOKENS` | No | `96` | `.env` / Render | Maximum output tokens requested per commentary upgrade. |
| `AI_QA_MAX_OUTPUT_TOKENS` | No | `256` | `.env` / Render | Maximum output tokens requested per Q&A answer. |
| `AI_MAX_FALLBACK_ATTEMPTS` | No | `2` | `.env` / Render | Maximum Gemini HTTP attempts (1 primary + fallbacks, clamped 1–5) per request. |

---

## Installation and Local Development

1. **Clone and install dependencies:**

   ```bash
   git clone <repository-url>
   cd <repository-directory>
   npm ci --include=optional
   ```

2. **Create `.env` from `.env.example`:**

   ```bash
   cp .env.example .env
   ```

   Populate `DATABASE_URL` and `JWT_SECRET` (at least 32 characters). Optionally add `REDIS_URL` and `GEMINI_API_KEY`.

3. **Run database migrations:**

   ```bash
   npm run db:migrate
   ```

   *(Note: `server.ts` also runs migrations automatically on startup once PostgreSQL is reachable.)*

4. **Start the local development server:**

   ```bash
   npm run dev
   ```

   This starts Express on `http://localhost:3000` with Vite middleware mounted for HMR/frontend assets, the WebSocket hub at `ws://localhost:3000/ws`, and the demo match simulator.

5. **Optional — Promote an existing user to admin:**

   Sign up a user via the UI or `POST /api/auth/signup`, then run:

   ```bash
   npm run admin:promote -- user@example.com
   ```

### Available `npm` Scripts

| Script | Command | Description |
| --- | --- | --- |
| `dev` | `tsx server.ts` | Runs the Express + Vite middleware + simulator server in development mode. |
| `build` | `vite build` | Compiles the React frontend into `dist/` and copies `src/assets` (if present). |
| `start` | `NODE_ENV=production node server.ts` | Starts the production Express server serving `dist/`, `/api`, `/ws`, and simulator. |
| `preview` | `vite preview` | Previews the built Vite static bundle independently (no Express backend). |
| `test` | `tsx --test tests/*.test.ts` | Executes all unit and integration-style test suites under `tests/`. |
| `lint` | `tsc --noEmit` | Runs TypeScript type checking across frontend, shared, server, and test files. |
| `db:migrate` | `tsx server/db/migrate.ts` | Applies pending SQL files in `server/db/migrations/` to `DATABASE_URL`. |
| `admin:promote` | `tsx server/auth/promoteAdmin.ts` | Promotes a user email to `role = 'admin'` in PostgreSQL. |
| `clean` | `rm -rf dist` | Deletes the frontend production build output directory. |

---

## API Overview

All REST endpoints are mounted under `/api`. Authenticated routes expect an `Authorization: Bearer <jwt>` header.

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Liveness check (`{ "status": "ok" }`). |
| `GET` | `/api/realtime/status` | Public | Redis Pub/Sub connectivity, degraded mode status, and instance ID diagnostics. |
| `POST` | `/api/auth/signup` | Public | Register a new `fan` user and return JWT + user profile. |
| `POST` | `/api/auth/login` | Public | Authenticate by email/password and return JWT + user profile. |
| `GET` | `/api/matches` | Public | List retained matches (non-demo + up to 2 recent completed demo + active demo). |
| `GET` | `/api/matches/:id/balls` | Public | Fetch up to 500 deliveries since `?since=<seq>`. |
| `POST` | `/api/matches/:id/simulate` | Admin JWT | Manually generate and persist a single delivery (`SimulateRequest`). |
| `GET` | `/api/matches/:id/predictions/me` | JWT | Fetch the authenticated user's predictions for the match. |
| `POST` | `/api/matches/:id/predictions` | JWT | Submit an over run-bucket prediction (`0-5`, `6-10`, `11+`). |
| `GET` | `/api/matches/:id/leaderboard` | Public | Paginated match prediction leaderboard (`?limit=50&offset=0`). |
| `GET` | `/api/matches/:id/chat` | Public | Paginated match chat messages (`?beforeId=<id>&limit=50`). |
| `POST` | `/api/matches/:id/chat` | JWT | Post a moderated, rate-limited chat message to the match room. |
| `GET` | `/api/matches/:id/commentary` | Public | Fetch up to 500 ball commentary entries since `?since=<seq>`. |
| `POST` | `/api/matches/:id/qa` | JWT | Ask a match or cricket question (`?` -> `{ answer, source, groundedSeq, cached? }`). |
| `GET` | `/api/admin/ai/usage` | Admin JWT | Inspect daily/per-match AI request logs, budgets, cooldowns, and fallback counts (`?matchId=`). |
| `GET` | `/api/dev/demo-match/audit` | Public *(Dev only)* | Inspect demo match retention counts and AI usage (`404` in production). |
| `POST` | `/api/dev/demo-match/reset` | Public *(Dev only)* | Manually rotate/start a fresh demo match (`404` in production). |
| `WS` | `/ws` | Public | Live WebSocket stream (`?matchId=<id>&since=<seq>`) with replay and heartbeats. |

### Example Requests and Responses

**Sign up (`POST /api/auth/signup`)**

```json
// Request
{
  "name": "Aarav Sharma",
  "email": "aarav@example.com",
  "password": "secure-password-123"
}

// Response (201 Created)
{
  "token": "<jwt-token>",
  "user": {
    "id": "6814624d-0000-4000-8000-000000000001",
    "email": "aarav@example.com",
    "name": "Aarav Sharma",
    "role": "fan"
  }
}
```

**Place a Prediction (`POST /api/matches/:id/predictions`)**

```json
// Request (Authorization: Bearer <jwt-token>)
{
  "innings": 1,
  "overNumber": 4,
  "bucket": "6-10"
}

// Response (201 Created)
{
  "prediction": {
    "id": 42,
    "matchId": "demo-1798391706765-7494",
    "userId": "6814624d-0000-4000-8000-000000000001",
    "innings": 1,
    "overNumber": 4,
    "bucket": "6-10",
    "status": "pending",
    "actualRuns": null,
    "actualBucket": null,
    "pointsAwarded": 0,
    "createdAt": "2026-01-01T12:00:00.000Z",
    "settledAt": null
  }
}
```

**Ask Match Q&A (`POST /api/matches/:id/qa`)**

```json
// Request (Authorization: Bearer <jwt-token>)
{
  "question": "What is the current score and required run rate?"
}

// Response (200 OK)
{
  "answer": "IND are 74/2 after 8.2 overs (1st innings, CRR 8.88). No target is set yet because this is the first innings.",
  "source": "fallback",
  "groundedSeq": 52
}
```

---

## Testing

The test suite uses Node's built-in test runner (`node:test`) executed via `tsx`:

```bash
# Run all 18 unit/integration-style test files (119 tests)
npm test

# Run TypeScript type checking
npm run lint

# Verify Vite production frontend bundle
npm run build
```

Test coverage in `tests/` includes:

- **Match & Simulator Logic:** `scoring.test.ts`, `simulator.test.ts`, `trajectory.test.ts`, `demoRotation.test.ts`, `demoLifecycleAndRedis.test.ts`
- **API, Auth & Realtime:** `health.test.ts`, `env.test.ts`, `auth.test.ts`, `predictions.test.ts`, `chat.test.ts`, `ws.test.ts`, `wsReplay.test.ts`, `matchClient.test.ts`
- **AI & Q&A Pipeline:** `ai.test.ts`, `aiOptimization.test.ts`, `aiFallbackRouter.test.ts`, `qaClassifier.test.ts`, `qaRootCause.test.ts`

*(Note: Test suites use in-memory fake PostgreSQL pools, `MockRedisBroker`, and stubbed Gemini clients so they run deterministically without live Supabase, Redis, or Gemini network calls.)*

---

## Deployment

Krikbuzz Live runs as a **single Node.js Web Service** on Render paired with **Supabase PostgreSQL** and **Redis**.

1. **Build & Start Commands (Render Web Service):**
   - **Build Command:** `npm ci --include=optional && npm run build`
   - **Start Command:** `npm start` *(executes `NODE_ENV=production node server.ts`)*
   - Do **not** run `vite`, `vite dev`, or `npm run dev` in production. In `production`, `server.ts` serves static assets from `dist/`, forwards non-`/api` and non-`/ws` GET requests to `dist/index.html`, and binds to `0.0.0.0:${PORT}`.

2. **Database Setup (Supabase PostgreSQL):**
   - Set `DATABASE_URL` to your Supabase connection string.
   - Leave `DATABASE_SSL=auto` (or `true` with `DATABASE_SSL_CA` / `DATABASE_SSL_CA_PATH` if enforcing custom CA verification).
   - Migrations (`001`–`005`) run automatically at server startup and can also be run manually with `npm run db:migrate`.

3. **Redis Setup (Render Key Value / Redis):**
   - Set `REDIS_URL` (required when `NODE_ENV=production`; server startup fails fast if missing).
   - Render internal hostnames (e.g., `red-xxxxxxxxxx`) only resolve inside Render's private network. If an internal Render hostname is reused outside Render, the server logs a single diagnostic warning and falls back to local single-instance WebSocket delivery (`GET /api/realtime/status` reports `degraded: true`).

4. **Required Production Secrets:**
   - Set a strong 32+ character `JWT_SECRET`.
   - Optionally configure `GEMINI_API_KEY` and tune `AI_MAX_*` budget variables.

---

## Project Structure

```text
.
├── server.ts                          # Process entrypoint: Express + Vite/dist + WS + Redis + Simulator lifecycle
├── vite.config.ts                     # Vite 8 + React + Tailwind v4 build config & asset copy plugin
├── tsconfig.json                      # Shared TypeScript compiler settings
├── package.json                       # Scripts and dependencies
├── .env.example                       # Documented environment variable template
├── index.html                         # SPA HTML shell
├── metadata.json                      # Studio applet metadata
├── shared/
│   ├── constants.ts                   # Shared constants (budgets, WS limits, prediction rules, demo limits)
│   └── contracts.ts                   # Canonical TypeScript interfaces for REST, WS, DB & AI payloads
├── server/
│   ├── app.ts                         # Express app factory & global middleware setup
│   ├── config/env.ts                  # Typed environment loader & production validation
│   ├── middleware/errorHandler.ts     # Structured JSON error & AppError mapper
│   ├── auth/                          # JWT signing/verification, bcrypt hashing, RBAC middleware, admin CLI
│   ├── db/
│   │   ├── pool.ts                    # PostgreSQL pool & Supabase TLS configuration
│   │   ├── migrate.ts                 # Idempotent SQL migration runner
│   │   └── migrations/                # Versioned SQL migrations (001 through 005)
│   ├── redis/
│   │   ├── index.ts                   # Redis Pub/Sub factory & status tracking
│   │   └── pubsub.ts                  # Channel publisher/subscriber & cross-instance deduplication
│   ├── ws/hub.ts                      # Native WebSocket hub, replay buffer, and 30s heartbeat
│   ├── routes/                        # REST routers (health, auth, matches, predictions, chat, ai)
│   └── services/
│       ├── match/                     # Match repository, retention/rotation, scoring & 6 demo fixtures
│       ├── simulator/                 # Weighted delivery generator & 4s match simulation loop
│       ├── predictions/               # Over prediction validation, persistence & automatic settlement
│       ├── chat/                      # Chat persistence, profanity moderation & rate limiter
│       └── ai/                        # Classifier, Gemini client, fallback router, budgets, cache & prompts
├── src/
│   ├── main.tsx & App.tsx             # React root & error boundary
│   ├── index.css                      # Tailwind v4 theme tokens & light/dark stadium palette
│   ├── pages/MatchCentrePage.tsx      # Main responsive match centre layout & tab orchestrator
│   ├── hooks/                         # useAuth, useMatchStream (WS + fallback sync), useTheme
│   ├── services/                      # Typed API client, auth token storage, scorecard & trajectory builders
│   └── components/                    # Scoreboard header, feeds, scorecard, chart, predictions, chat, Q&A, diagnostics
├── tests/                             # 18 automated node:test suites covering backend, WS, AI & shared logic
├── public/assets/                     # Public static image assets
└── docs/                              # Earlier internal design/continuity planning notes
```

---

## Future Improvements

The following capabilities are **not** currently implemented in the repository and represent natural next steps:

- **Live External Cricket Data Adapters:** Replace or supplement `DemoMatchSimulator` with real-world cricket feed ingestion while retaining the same `MatchState`, `deliveries`, and `wsHub` pipeline.
- **Distributed Rate Limiting & Q&A Cache:** Move in-memory `ChatRateLimiter`, `QaRateLimiter`, and `MatchQaCache` into Redis so limits and cached Q&A answers are shared across multiple server instances.
- **Admin Match Creation & Scheduling UI:** Expose UI controls for `admin` users to create custom matches, trigger `POST /api/matches/:id/simulate`, and view `/api/admin/ai/usage` metrics inside the app.
- **Account Management Flows:** Add email verification, password reset, and user profile management beyond basic signup/login.
- **End-to-End Integration Tests Against Real Infrastructure:** Complement the existing unit/mocked test suite with automated tests running against live PostgreSQL, Redis, and headless browser WebSocket sessions.

---

For deep technical architecture, database ER diagrams, real-time sequence flows, and AI routing internals, see [ARCHITECTURE.md](./ARCHITECTURE.md).
