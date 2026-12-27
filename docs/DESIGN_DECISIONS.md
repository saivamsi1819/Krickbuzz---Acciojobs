# Design Decisions — Krikbuzz Live

Authoritative record of agreed architectural and technical decisions. Update this file whenever a decision changes, and sync any affected documents.

---

## DD-001: Modular Monolith on a Single Public Origin
- **Decision:** Build frontend, REST API, WebSocket hub, simulator, and domain services in one repository deployed as a single Node.js service.
- **Reason:** Simplest structure for a 3-day project, eliminates CORS complexity, keeps REST and WebSockets on one origin, and fits Render Free Tier cleanly.
- **Constraints:** Separate logical boundaries (`server/routes`, `server/services`, `server/auth`, `server/db`, `server/ws`, `shared`, `src`).
- **Rejected Alternatives:** Microservices, separate static frontend + backend deployments (adds CORS, duplicate cold starts, and extra free-tier quota overhead).

## DD-002: Native WebSockets (`ws`) at `/ws`
- **Decision:** Use the `ws` package attached directly to the Node HTTP server on path `/ws`.
- **Reason:** Zero overhead, full control over message envelopes, no extra dependencies or sticky-session infrastructure required for a single-instance app.
- **Constraints:** Shared JSON envelope `{ type, payload, timestamp }`.
- **Rejected Alternatives:** Socket.IO (heavier protocol and unnecessary abstraction for single-node fan-out), Server-Sent Events (one-way only, inconvenient for bidirectional ping/subscriptions/chat actions).

## DD-003: Supabase Free PostgreSQL via Backend-Only Pool
- **Decision:** Use Supabase Free PostgreSQL accessed strictly from Express services via `pg.Pool`.
- **Reason:** Free managed PostgreSQL with zero credit card requirement, strong transactional guarantees for persist-before-broadcast and sequence uniqueness.
- **Constraints:** Never expose `DATABASE_URL` or Supabase keys to the browser. Keep pool size small (`max: 5`) to respect free-tier connection limits. Create pool lazily so Stage 0 runs even without `DATABASE_URL`.
- **Rejected Alternatives:** Direct browser-to-Supabase queries (violates backend-as-source-of-truth requirement), Redis (paid/extra hosting dependency), SQLite local file (ephemeral filesystem on Render Free loses state on restart/deploy).

## DD-004: Zero-Cost Deployment on Render Free Web Service
- **Decision:** Deploy as a single Render Free Web Service serving `dist/`, `/api/*`, and `/ws`.
- **Reason:** Supports Node.js + persistent WebSockets over HTTPS/WSS without billing activation.
- **Constraints:** Expect sleep/cold starts after idle periods. Simulator must recover from PostgreSQL without replaying a backlog of missed balls.
- **Rejected Alternatives:** Serverless-only functions (poor fit for 3-second server-driven loop and persistent WebSockets), paid VPS/containers.

## DD-005: Persist-Before-Broadcast & No Backlog Replay
- **Decision:** Every simulated delivery is persisted in PostgreSQL inside a transaction before being broadcast on `/ws`. On restart, resume from the persisted sequence number without catching up missed wall-clock ticks.
- **Reason:** Guarantees consistent state between REST snapshots, WebSocket clients, and prediction settlement; prevents burst spam after Render cold starts.
- **Constraints:** `(match_id, sequence)` must have a unique constraint.

## DD-006: Authoritative Demo Match ID `"demo"`
- **Decision:** The primary running match uses ID `"demo"` and is defined once in `shared/constants.ts`.
- **Reason:** Single unambiguous identifier across REST routes, DB keys, WS events, simulator, and UI.

## DD-007: AI Behind Backend Service Abstraction with Deterministic Fallbacks
- **Decision:** Use Gemini API free tier (`@google/genai`) strictly on the backend inside `server/services/ai/`, with deterministic rule-based fallbacks when no API key is present or free quota is exhausted.
- **Reason:** Guarantees zero paid API risk and keeps the app functional during offline/quota-limited demos.
- **Constraints:** Never enable billing, never use paid-only models, never call Gemini from the browser.

## DD-008: Erasable TypeScript Syntax for Server & Shared Modules
- **Decision:** Write server and shared modules using erasable TypeScript (string union types instead of runtime enums, explicit `.ts` relative imports, `import type` for type-only imports).
- **Reason:** Runs cleanly under Node 22 native type stripping (`node server.ts`), `tsx`, and `tsc --noEmit` without an extra server build step.
- **Constraints:** Frontend (`src/`) continues using Vite bundling.

## DD-009: Built-in `node:test` Runner
- **Decision:** Use Node 22's built-in `node:test` and `node:assert/strict` executed via `tsx --test`.
- **Reason:** Zero additional test framework dependencies and fast execution for Stage 0 through Stage 6.
- **Rejected Alternatives:** Jest/Vitest (extra dependency weight not needed yet).

## DD-010: Exact Health Endpoint Payload
- **Decision:** `GET /api/health` returns HTTP `200` with the exact JSON payload `{"status":"ok"}`.
- **Reason:** Explicit Stage 0 requirement; avoids leaking server metadata, env info, or database errors on a public probe.
- **Note:** If a DB readiness check is needed in Stage 1, expose it separately (e.g., `/api/ready`) and document it in `API_CONTRACT.md`.

## DD-011: Keep Existing AI Studio Build Environment Compatible
- **Decision:** Use port `3000` by default, mount `vite.middlewares` inside `server.ts` during development, and leave `vite.config.ts` HMR toggle untouched.
- **Reason:** Preserves seamless preview in AI Studio and local development while keeping the exact same `server.ts` entry point for production.

## DD-012: Stateless HS256 JWT + bcrypt (Stage 1 Resolution)
- **Decision:** Replace Stage 0's planned opaque DB `sessions` + `scrypt` design with `bcryptjs` password hashing and stateless HS256 JWTs signed with `JWT_SECRET` (minimum 32 characters, no hardcoded fallback). Public signup endpoints are `POST /api/auth/signup` and `POST /api/auth/login` with roles `'fan' | 'admin'`.
- **Reason:** Aligns with the agreed Stage 1 contract, avoids extra session table lookups per login while still reloading the user's current role from PostgreSQL on protected requests (`requireAuth`).
- **Constraints:** Public signup always forces `'fan'`. Admin promotion is CLI-only (`npm run admin:promote -- <email>`).

## DD-013: Standardized `seq` Naming & Stage 1 Match Endpoints
- **Decision:** Use `seq` across SQL (`UNIQUE (match_id, seq)`) and JSON (`GET /api/matches/:id/balls?since=<seq>`). Expose `GET /api/matches`, `GET /api/matches/:id/balls`, and admin-only `POST /api/matches/:id/simulate`.
- **Reason:** Single consistent identifier across database constraints, simulator recovery, REST pagination, and upcoming Stage 2 WebSocket replay.

## DD-014: Strict PostgreSQL TLS Certificate Verification by Default
- **Decision:** Default `rejectUnauthorized: true` in `server/db/pool.ts` and support `DATABASE_SSL_CA` / `DATABASE_SSL_CA_PATH` for Supabase's `Supabase Root 2021 CA`.
- **Reason:** Prevents silently disabling TLS certificate validation. Any override (`DATABASE_SSL_REJECT_UNAUTHORIZED=false`) must be explicitly set by the operator.

## DD-015: Consolidated 4-Stage Roadmap
- **Decision:** Align stage labels to Stage 0 (Foundation), Stage 1 (Backend, Auth, DB & Persistent Simulator), Stage 2 (WebSocket Ball Fan-out, Replay & Live UI), Stage 3 (Predictions, Leaderboard & Chat), Stage 4 (Gemini Commentary, Ask Match & Render Deployment).
- **Reason:** Matches the authoritative Stage 1 execution plan cleanly without changing core architecture.

## DD-016: Single Current Demo Match Lifecycle (Updated)
- **Decision:** Keep at most **one** current demo match in PostgreSQL at a time (superseding the earlier archived-demo policy). Legacy demo matches (`demo`, `demo-2`, `demo-3`) and their 706 deliveries were deleted transactionally. New demo matches receive a unique timestamped ID (`demo-<timestamp>-<hex>`) matching strict `isDemoMatchId()` so unrelated matches and users can never be affected.
- **Restart & Completion:** Server restarts always reuse the existing demo match (even when `completed`). Viewing a completed match never resets it.
- **Explicit Replacement:** Replacing the demo match uses the development-only endpoint `POST /api/dev/demo-match/reset` (not mounted in production) and the dev-only **Start New Demo Match** control with inline confirmation. It stops the current simulator, transactionally deletes the old demo match and deliveries, creates one fresh match at `seq = 0`, starts one new simulator, and publishes `demo:reset`.

## DD-017: Stage 2 WebSocket `ball` Contract & Race-Free Replay Buffering
- **Decision:** Emit live and replayed deliveries on `/ws?matchId=<id>&since=<seq>` with `{ type: "ball", seq, payload: { ball, match? }, timestamp }`, using per-client bounded replay buffering (`MAX_WS_REPLAY_BUFFER = 500`) and `replay:complete` acknowledgement.
- **Reason:** Prevents missing or duplicating deliveries committed during an in-flight PostgreSQL replay query, isolates matches into separate rooms, and protects server memory against slow or stalled clients (`MAX_WS_BUFFERED_BYTES = 1MB`).
- **Diagnostics:** Interactive disconnect/reconnect/reset test controls live strictly behind `import.meta.env.DEV` so production bundles exclude them completely.

## DD-018: Mandatory Redis Pub/Sub for Cross-Instance Broadcasting
- **Decision:** Use the official `redis` (`node-redis`) client with dedicated publisher and subscriber connections configured strictly via server-side `REDIS_URL` (Render Key Value Free, $0/month, 25 MB RAM, 50 connections, in-memory only).
- **Reason:** Enables multi-instance WebSocket fan-out over `krikbuzz:match:ball:<matchId>` and `krikbuzz:demo:reset` while keeping PostgreSQL as the sole persistent source of truth for scores, deliveries, and replay recovery.
- **Constraints:** Never expose `REDIS_URL` to frontend or logs; never silently claim cross-instance coordination works when Redis is disconnected; enforce `REDIS_URL` on production startup; deduplicate `(matchId, seq)` on both bus and WebSocket client level; keep simulator non-blocking during Redis outages.

## DD-019: Stage 4 Gemini Interactions API, Transparent Fallbacks & Prompt Isolation
- **Decision:** Implement server-side AI features inside `server/services/ai/` using `@google/genai` `ai.interactions.create` (`store: false`, `thinking_level: 'minimal'`, `8s` timeout). Persist commentary idempotently in `delivery_commentary` keyed by `(match_id, seq)` and broadcast asynchronously post-commit.
- **Reason:** Keeps the app fully functional and honest when Gemini is unset/slow/quota-exhausted (`source: 'gemini' | 'fallback'`), avoids blocking the 3s simulator loop, eliminates prompt-injection risk via explicit `<user_question>` delimiters, and keeps Match Q&A strictly match-isolated and free-tier safe (`5 / 30s` rate limit).
- **Constraints:** Never call Gemini from the browser, never expose `GEMINI_API_KEY`, never pass deprecated generation parameters, never persist Q&A user secrets/prompts, and never invent cricket facts unavailable in PostgreSQL.

## DD-020: Hybrid Commentary, Model Routing & Shared PostgreSQL AI Budget Manager
- **Decision:** Deliver immediate deterministic commentary for **every** ball (`0` Gemini calls) and selectively upgrade only high-value events (`match_complete`, `innings_end`, `wicket`, `milestone`, `six`, `four`, optional `over_summary`) using `gemini-3.5-flash-lite` (`GEMINI_COMMENTARY_MODEL`, `max_output_tokens: 96`). Route open-ended Match Q&A to `gemini-helium` (`GEMINI_QA_MODEL`, `max_output_tokens: 256`) after deterministic zero-quota lookup and state-fingerprinted caching. Enforce per-match and daily budgets across all instances via PostgreSQL (`ai_request_log` + `ai_fallback_daily` serialized with `pg_advisory_xact_lock`).
- **Reason:** Calling Gemini on every delivery of a 249-ball T20 consumed ~249 requests/match (~54k–59k input tokens). Hybrid selection + hard per-match cap (`30`) reduces commentary calls by ~88% (~2,850–3,150 input tokens/match on compact prompts) while preventing multi-instance races, restart resets, and duplicate upgrades.
- **Constraints:** Never count deterministic fallbacks or cache hits as Gemini requests. Dedup commentary events in Redis by `comm:<matchId>:<seq>:<source>` so `gemini` upgrades can follow initial `fallback` broadcasts. Expose `GET /api/admin/ai/usage` strictly to admins with an honest disclaimer that counters are app-tracked only. Never route to paid Gemini models (`gemini-4-neon`, `gemini-4-carbon`, `gemini-4-argon`).

## DD-021: Configurable Sequential Gemini Model Fallback Router
- **Decision:** Route commentary (`GEMINI_COMMENTARY_MODEL` + `GEMINI_COMMENTARY_FALLBACK_MODELS`) and Match Q&A (`GEMINI_QA_MODEL` + `GEMINI_QA_FALLBACK_MODELS`) through `server/services/ai/router.ts` sequentially, capped by `AI_MAX_FALLBACK_ATTEMPTS` (default `2`, max `5`), with zero hardcoded model IDs inside router logic.
- **Reason:** Improves availability against transient provider errors, model-specific rate limits, timeouts, and unavailable model IDs without ever spraying parallel requests, bypassing shared budgets, or retrying permanent auth/config/input failures.
- **Constraints:** Every actual Gemini call (primary + each fallback attempt) reserves and counts against the exact same PostgreSQL global daily, per-task daily, and per-match budgets. To disable AI and use deterministic fallbacks only, set `AI_COMMENTARY_ENABLED=false` and/or unset `GEMINI_API_KEY`. Always check real model availability and quotas in Google AI Studio; never invent guaranteed free-tier limits.

## DD-022: Disable Stacked `@google/genai` SDK Retries & Add Per-Class Model Cooldowns
- **Decision:** Explicitly disable built-in SDK retries in `server/services/ai/client.ts` (`retryOptions: { attempts: 1 }` on `GoogleGenAI` and `{ retries: { strategy: 'none' }, timeout_ms }` on `ai.interactions.create`), classify hard daily quota errors (`QUOTA_EXHAUSTED_HARD`) separately from transient rate limits (`RESOURCE_EXHAUSTED`) and overloads (`SERVICE_UNAVAILABLE`), and track temporary per-`(feature, model)` cooldowns in `server/services/ai/availability.ts`.
- **Reason:** `@google/genai@2.32.0` defaults `interactions.create()` to `maxRetries: 4` (up to 5 HTTP calls per call) on `408`/`409`/`429`/`5XX`, which would silently multiply real Gemini API usage up to 5× beyond `ai_request_log` reservations and repeatedly retry hard daily quota failures.
- **Constraints:** Never permanently disable a model after a single transient failure; never claim to know Google's exact quota reset window unless the API response explicitly provides `Retry-After` or `retryDelay`. Cooldown skips do not reserve budget or make API calls.

