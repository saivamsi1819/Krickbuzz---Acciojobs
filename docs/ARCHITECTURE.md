# Architecture — Krikbuzz Live

## High-Level Topology

Krikbuzz Live is a **single modular monolith** deployed on one **Render Free Web Service** and backed by **Supabase Free PostgreSQL**. Both REST API requests and WebSocket upgrades share the same HTTP server and public origin.

```
[ Browser (React SPA) ]
    │  ├── HTTPS GET /            (Static built assets from dist/)
    │  ├── HTTPS /api/*           (Express REST API)
    │  └── WSS   /ws              (Native WebSocket via ws)
    ▼
[ Single Node.js Service (server.ts) ]
    ├── Express App (server/app.ts)
    │     ├── Routes (server/routes/*)
    │     ├── Middleware (error handling, Stage 3 auth, rate limits)
    │     └── Static dist/ + SPA fallback (prod) OR Vite middleware (dev)
    ├── WebSocket Hub (server/ws/hub.ts)
    │     └── Native ws server attached to HTTP server at /ws
    ├── Domain Services (server/services/*, server/auth/*)
    │     ├── simulator     (3s delivery loop — Stage 2)
    │     ├── match         (pure state & scoring engine — Stage 2)
    │     ├── auth          (users, passwords, sessions — Stage 3)
    │     ├── predictions   (wagers/picks & settlement — Stage 4)
    │     ├── chat          (fan messages & moderation — Stage 4)
    │     └── ai            (Gemini free tier + deterministic fallback — Stage 5)
    └── PostgreSQL Pool (server/db/pool.ts)
          └── Backend-only pg.Pool → Supabase Free PostgreSQL
```

## Module Responsibilities

| Module | Path | Responsibility |
| --- | --- | --- |
| Entry point | `server.ts` | Loads env, creates HTTP server, mounts Express + Vite (dev) or static dist (prod), attaches WS hub, handles graceful shutdown. |
| Express factory | `server/app.ts` | Configures JSON parsing, mounts `/api` routers, handles `/api/*` 404s and errors. Exported separately for testing. |
| Env config | `server/config/env.ts` | Reads and validates server-only environment variables with safe defaults. |
| Database pool | `server/db/pool.ts` | Lazy `pg.Pool` singleton with conservative pool size (`max: 5` for Supabase Free) and clean shutdown helper. |
| Migrations | `server/db/migrations/` | Ordered, idempotent SQL migration files (added in Stage 1). |
| WebSocket hub | `server/ws/hub.ts` | Manages `/ws` connections, heartbeat pings, room/match tracking, and typed JSON broadcasts. |
| Auth | `server/auth/` | Registration, login, `scrypt` password hashing, session verification (Stage 3). |
| Simulator | `server/services/simulator/` | Generates one delivery every 3 seconds when active; persists before broadcast; recovers from DB without backlog replay (Stage 2). |
| Match engine | `server/services/match/` | Pure scoring rules (runs, extras, wickets, strike rotation, overs, innings, result) and snapshot queries (Stage 2). |
| Predictions | `server/services/predictions/` | Prediction submission, lock windows, idempotent settlement, leaderboard queries (Stage 4). |
| Chat | `server/services/chat/` | Message validation, persistence, pagination, broadcast (Stage 4). |
| AI service | `server/services/ai/` | Gemini free-tier adapter behind a narrow interface with deterministic fallbacks (Stage 5). |
| Shared contracts | `shared/` | Non-secret constants (`MATCH_ID = "demo"`) and TypeScript types shared by server and client. |
| Frontend | `src/` | React 19 + TypeScript + Vite SPA consuming same-origin `/api/*` and `/ws`. |
| Tests | `tests/` | Automated tests using Node's built-in `node:test` runner via `tsx`. |

## Critical Data Flows

### Delivery Loop & Recovery (Stage 2)
1. Server startup queries `matches` and latest `deliveries.sequence` for `"demo"`.
2. State is rebuilt/loaded from the persisted snapshot; **no overdue balls are backfilled** for downtime during cold starts or restarts.
3. Every 3 seconds while active:
   - Simulator computes the next delivery using the pure match engine.
   - A PostgreSQL transaction inserts the delivery (unique `(match_id, sequence)`) and updates the match snapshot atomically.
   - Only **after** `COMMIT` succeeds does the WebSocket hub broadcast `ball:recorded` and settle eligible predictions.
   - AI commentary (Stage 5) enriches asynchronously or via deterministic fallback so it never blocks delivery persistence.

### Client Synchronization
1. Browser loads SPA from the same origin as the API.
2. Initial snapshot is loaded via REST (`GET /api/match/demo`) and live updates arrive over `/ws`.
3. On WebSocket reconnect, the client compares `lastSequence` against the server's latest sequence and reconciles idempotently by `(matchId, sequence)` to eliminate duplicates or gaps.

## Security Boundaries

- **Browser never talks to PostgreSQL.** All DB credentials live strictly in server `process.env`.
- **Secrets never use `VITE_` prefix.** `DATABASE_URL` and `GEMINI_API_KEY` are server-only.
- **SQL safety:** All queries use parameterized placeholders (`$1, $2, ...`).
- **XSS safety:** Chat messages, usernames, and AI output are rendered as plain React text nodes (no raw HTML injection).
- **Single origin:** Avoids wildcard CORS; REST and WS share the exact host.
- **Health endpoint:** `GET /api/health` returns only `{"status":"ok"}` with zero internal diagnostics or secrets.

## Deployment Architecture (Render Free)

- Single Web Service runs `npm start` (`node server.ts` on Node 22).
- `npm run build` outputs frontend bundle to `dist/`.
- Render terminates TLS and forwards HTTP/WS traffic to `process.env.PORT`.
- Free-tier cold starts spin down after inactivity; recovery guarantees in `docs/DATABASE.md` and Stage 2 ensure clean resumption when the next request wakes the service.
