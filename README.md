# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre built as a modular monolith over a single public origin. It will feature a continuously running server-driven demo match (`matchId: "demo"`), live scoreboard, ball-by-ball feed, authentication, predictions, leaderboard, fan chat, AI commentary, and grounded match Q&A.

The entire project is designed to be free to build, test, and deploy without paid services, credit cards, billing activation, or paid API usage.

## Architecture Summary

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4 (mobile-first responsive UI)
- **Backend:** Node.js 22, Express 4, TypeScript, native WebSockets (`ws`) at `/ws`
- **Database:** Supabase Free PostgreSQL accessed strictly from the backend via a `pg` connection pool
- **AI (Stage 5):** Gemini API free tier behind a backend service abstraction with deterministic fallbacks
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
- A free-tier Gemini API key (`GEMINI_API_KEY`) — optional, used starting in Stage 5 with deterministic fallback when unset or quota-exhausted.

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
| `DATABASE_SSL` | No (auto for non-local) | Server only | Set `true` or `false` to override SSL mode |
| `GEMINI_API_KEY` | Optional (Stage 5) | Server only | Gemini API free-tier key |
| `DEMO_MATCH_ID` | No (default `demo`) | Server | Authoritative demo match identifier |

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start Express + WebSocket server with Vite dev middleware on port 3000 |
| `npm run build` | Build the React frontend into `dist/` |
| `npm start` | Start the Node.js server serving `dist/`, `/api/*`, and `/ws` |
| `npm test` | Run automated backend tests (`node:test` via `tsx`) |
| `npm run lint` | Type-check the codebase with `tsc --noEmit` |
| `npm run clean` | Remove build artifacts (`dist/`) |

## Project Structure

```
server.ts                  # HTTP + Express + WebSocket entry point
server/
  app.ts                   # Express app factory
  config/env.ts            # Server-only environment validation
  db/pool.ts               # PostgreSQL connection pool (lazy)
  db/migrations/           # SQL migrations (added starting Stage 1)
  middleware/errorHandler.ts
  routes/                  # Express routers (health in Stage 0)
  ws/hub.ts                # Native WebSocket server at /ws
  auth/                    # Auth & authorization boundary (Stage 3)
  services/
    simulator/             # Cricket simulator boundary (Stage 2)
    match/                 # Match state & score calculations (Stage 2)
    predictions/           # Predictions & leaderboard boundary (Stage 4)
    chat/                  # Fan chat boundary (Stage 4)
    ai/                    # AI commentary & Q&A boundary (Stage 5)
shared/
  constants.ts             # Shared non-secret constants (match ID, intervals)
  contracts.ts             # Shared TypeScript contracts
src/                       # React + Vite frontend
tests/                     # Automated unit/integration tests
docs/                      # Authoritative project documentation
```

## Stage 0 Endpoints

- `GET /api/health` → returns exactly `{"status":"ok"}`
- `WS /ws` → WebSocket skeleton accepting connections and returning a `system:connected` frame

## Deployment (Render Free Web Service)

1. Create a free Render Web Service connected to this repository.
2. Build command: `npm install && npm run build`
3. Start command: `npm start`
4. Configure environment variables (`NODE_ENV=production`, `DATABASE_URL`, optional `GEMINI_API_KEY`, `APP_URL`) in the Render dashboard.
5. Configure Health Check Path as `/api/health`.
6. Do not configure paid instances, Redis add-ons, or separate frontend/backend services.
