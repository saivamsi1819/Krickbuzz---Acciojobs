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
    │     ├── simulator     (3s delivery loop — Stage 1)
    │     ├── match         (pure state & scoring engine — Stage 1)
    │     ├── auth          (users, passwords, JWT — Stage 1)
    │     ├── predictions   (over picks & settlement — Stage 3)
    │     ├── chat          (fan messages & moderation — Stage 3)
    │     └── ai            (Gemini free tier + deterministic fallback — Stage 4)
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
| AI service | `server/services/ai/` | Gemini free-tier adapter (`ai.interactions.create`, `gemini-helium`, `store: false`), deterministic commentary/Q&A fallbacks, rate limiter, match-isolated PG repository (Stage 4). |
| Shared contracts | `shared/` | Non-secret constants (`DEMO_MATCH_ID = "demo"`, Redis channel prefixes, AI limits) and TypeScript types shared by server and client. |
| Frontend | `src/` | React 19 + TypeScript + Vite SPA consuming same-origin `/api/*` and `/ws`. |
| Tests | `tests/` | Automated tests using Node's built-in `node:test` runner via `tsx`. |

## Critical Data Flows

### Auth & Authorization Flow (Stage 1)
1. Public signup (`POST /api/auth/signup`) validates inputs, normalizes email, hashes password with `bcryptjs`, forces `role = 'fan'`, persists to `users`, and returns `{ token, user }` (HS256 JWT signed with `JWT_SECRET`).
2. Login (`POST /api/auth/login`) verifies email/password against bcrypt hash and returns `{ token, user }`.
3. Protected routes verify the Bearer token signature/expiry and reload the user record from PostgreSQL so current roles are always enforced server-side.
4. Admin promotion is restricted to the CLI tool `npm run admin:promote -- <email>` (never exposed over HTTP).

### Delivery Loop & Recovery (Stage 1)
1. On server startup, `DemoMatchSimulator.restore()` reads the persisted `matches` snapshot and `last_seq` for `"demo"`. **No overdue balls are backfilled** for downtime during cold starts or restarts.
2. Only one interval timer (`setInterval`, 3000ms) is started per process; overlapping ticks are skipped via an in-flight promise guard.
3. Each delivery (automatic tick OR admin `POST /api/matches/:id/simulate`) executes through the exact same `recordDeliveryTransaction()` path:
   - `BEGIN` → `SELECT ... FROM matches WHERE id = $1 FOR UPDATE` → pure `applyDeliveryToMatch()` → `INSERT INTO deliveries` → `UPDATE matches` → `COMMIT`.
   - In-memory `lastSeq` updates only after `COMMIT` succeeds.
4. On shutdown (`SIGINT`/`SIGTERM`), the timer stops, Redis pub/sub clients close, WebSocket hub closes, and any in-flight transaction finishes cleanly before closing the DB pool.
5. Strictly after `COMMIT`, `onDeliveryCommitted` calls `redisBus.publishBall(match, ball)` to publish to `krikbuzz:match:ball:<matchId>`. Every subscribed backend instance receives the event via Redis Pub/Sub and calls `wsHub.deliverBallToLocalRoom(match, ball)` (deduplicated at both bus and per-client `lastSentSeq` level).

### Redis Pub/Sub Failure Behavior
- Redis is **mandatory** for cross-instance broadcasting (`REDIS_URL`). In `production`, missing `REDIS_URL` fails fast on startup.
- Redis is used strictly for live Pub/Sub fan-out — **never** as persistent match history or source of truth.
- If Redis disconnects mid-run:
  - PostgreSQL writes continue uninterrupted; no committed delivery is lost.
  - The simulator is never blocked waiting on Redis.
  - `/api/realtime/status` and the UI banner honestly report `degraded: true` / `crossInstanceReady: false`.
  - Local clients on the emitting instance receive committed deliveries via `deliverBallToLocalRoom` (strictly checking `seq > lastSentSeq` so sequence integrity holds).
  - Clients on other instances or recovering after reconnect replay missed deliveries exclusively from PostgreSQL via `/ws?matchId=<id>&since=<lastSeq>`.

### Client Synchronization & Race-Free Replay (Stage 2)
1. Browser loads SPA from the same origin as the API, fetches `GET /api/matches` (at most one current demo match plus any unrelated matches), and checks `GET /api/realtime/status`.
2. For active matches, the browser opens `WS /ws?matchId=<id>&since=<lastSeq>`.
3. Server registers the socket in replay mode with a bounded buffer (`MAX_WS_REPLAY_BUFFER = 500`), sends `system:connected` and `match:snapshot`, streams DB rows `seq > since` in ascending order, flushes buffered live events skipping `seq <= lastSentSeq`, and emits `replay:complete`.
4. Client merges deliveries idempotently (`mergeBallIntoFeed`), ignores duplicates, detects gaps, and automatically reconnects/recovers from `since=<lastSeq>`.
5. On explicit dev-only demo replacement (`POST /api/dev/demo-match/reset`), a `demo:reset` event (published via Redis Pub/Sub + local WS) moves clients seamlessly to the fresh match ID at `seq = 0`.
6. Viewing a completed demo match loads read-only history from PostgreSQL without resetting it.

### Stage 4 Optimized AI Commentary, Fallback Router & Grounded Match Q&A Flow
1. Strictly after a delivery commits to PostgreSQL, `server.ts` executes two-phase non-blocking `generateAndPublishCommentary(match, ball)`:
   - **Phase 1 (every delivery, 0 Gemini calls):** Generates and persists immediate deterministic commentary (`source: 'fallback'`) and publishes to `krikbuzz:match:commentary:<matchId>` (dedup key `comm:<matchId>:<seq>:<source>` so a later Gemini upgrade is never swallowed).
   - **Phase 2 (selective highlights only):** `evaluateCommentaryEligibility()` checks `match_complete`, `innings_end`, `wicket`, `milestone` (50/100/150, high priority — bypasses `minIntervalMs`), `six`, `four`, and optional `over_summary` (standard priority — respects `AI_MIN_INTERVAL_MS`). Eligible events route sequentially through `executeWithModelFallback()` (`server/services/ai/router.ts`) using `GEMINI_COMMENTARY_MODEL` and optional comma-separated `GEMINI_COMMENTARY_FALLBACK_MODELS` (bounded by `AI_MAX_FALLBACK_ATTEMPTS`). Hidden `@google/genai` SDK retries are explicitly disabled (`retries: { strategy: 'none' }`, `retryOptions: { attempts: 1 }`) so every reservation equals one HTTP request, and `AiModelAvailabilityTracker` applies conservative temporary cooldowns per `(feature, model)` after repeated hard-quota, 404, or sustained transient errors. Successful upgrades update the existing row in place (`WHERE source = 'fallback'`) and broadcast the upgraded `gemini` commentary.
2. `POST /api/matches/:id/qa` requires JWT auth, validates input (`1..240` chars), enforces per-user rate limit (`5 / 30s`), queries strictly match-isolated context (`batters`, `bowlers`, `lastWicket`, last 12 deliveries), resolves factual queries deterministically (**0 Gemini calls**), checks the state-fingerprinted `MatchQaCache`, then routes open-ended queries sequentially through `executeWithModelFallback()` using `GEMINI_QA_MODEL` and optional `GEMINI_QA_FALLBACK_MODELS` (`max_output_tokens: 256`, `store: false`, `<user_question>` delimiter, `retries: { strategy: 'none' }`), falling back gracefully on exhaustion, cooldown, or failure.
3. **Error-aware retry & per-attempt budget policy:** Every actual Gemini request (primary and every fallback attempt) atomically reserves a slot in PostgreSQL (`pg_advisory_xact_lock` in `ai_request_log`) with `is_fallback` and `attempt_number` recorded. Only recoverable errors (`404`/`NOT_FOUND`, `429`/`RESOURCE_EXHAUSTED`, `500–504`/`UNAVAILABLE`/`OVERLOADED`/transient network errors, and `AI_TIMEOUT`) advance to the next configured model. Permanent errors (`401`/`403`/`API_KEY_INVALID`/`PERMISSION_DENIED`, `400`/`INVALID_ARGUMENT`, `AI_EMPTY_OUTPUT`) and exhausted budgets stop immediately.
4. `GET /api/admin/ai/usage?matchId=<id>` (`requireAuth` + `requireRole('admin')`) returns safe, credential-free app-tracked request/token/model/fallback counters with an explicit disclaimer that counters are not Google's official quota. Actual model availability and free-tier quotas must be verified in Google AI Studio.

## Frontend Match Centre, Trajectory, Scorecard & Theme

- **Pure Client Data Services (zero new dependencies):**
  - `src/services/trajectory.ts`: Builds authoritative innings score trajectory (`buildInningsTrajectory`, `buildMatchTrajectories`) strictly from persisted `DeliveryRecord[]` filtered by `match.id` + `innings` and deduplicated by `seq`. Starts at `(0.0, 0, 0)`, advances over positioning only when `ball.isLegal` is `true` (wides and no-balls do not advance overs), emits distinct wicket markers, and generates over-by-over Manhattan and run-rate summaries ready for single- or dual-innings comparison.
  - `src/services/scorecard.ts`: Computes batting rows, bowling rows (excluding byes/leg-byes from bowler runs, counting maidens and economy), extras breakdown, and fall of wickets from persisted deliveries.
- **Persistent Theme (`src/hooks/useTheme.ts`, `src/index.css`, `index.html`):**
  - Supports `light` / `dark` / `system` preference persisted in `localStorage` (`krikbuzz-theme`), defaulting to system `prefers-color-scheme`.
  - Uses Tailwind v4 `@custom-variant dark (&:where(.dark, .dark *));`, semantic CSS custom properties (`:root` / `.dark`), and a synchronous pre-paint inline `<script>` in `index.html` to prevent flash without resetting match, auth, or WebSocket state.
- **Mobile-First Navigation & Dev Isolation:**
  - Compact top header (`h-14`), mobile fixed bottom navigation (`Home`, `Live`, `Rankings`, `Profile`), desktop `12`-column layout (`8+4` side rail with `MiniWormCard` and top-5 leaderboard; full width on `Trajectory`), and collapsed `DevDiagnosticsPanel` strictly gated behind `import.meta.env.DEV`.
- **Match Q&A Resilience Note:**
  - `server/services/ai/client.ts` attaches a `.catch(() => undefined)` handler to the SDK promise before `Promise.race` timeouts to prevent unhandled rejections after timeout.
  - If the default QA model (`gemini-helium`) experiences transient `503` overload errors in Google AI Studio, configure `GEMINI_QA_FALLBACK_MODELS=gemini-3.5-flash-lite` (or set `GEMINI_QA_MODEL=gemini-3.5-flash-lite`) in the server environment.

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
