# Krikbuzz Live — Technical Architecture

This document describes the technical architecture, data model, real-time messaging pipeline, simulator lifecycle, AI routing subsystem, security controls, and deployment topology implemented in **Krikbuzz Live**.

---

## Table of Contents

1. [High-Level Architecture](#1-high-level-architecture)
2. [Frontend Architecture](#2-frontend-architecture)
3. [Backend Architecture](#3-backend-architecture)
4. [Database Architecture](#4-database-architecture)
5. [Match Simulator and Lifecycle](#5-match-simulator-and-lifecycle)
6. [Real-Time Communication](#6-real-time-communication)
7. [AI Architecture](#7-ai-architecture)
8. [Predictions and Leaderboard](#8-predictions-and-leaderboard)
9. [Fan Chat](#9-fan-chat)
10. [Security and Reliability](#10-security-and-reliability)
11. [Deployment Architecture](#11-deployment-architecture)

---

## 1. High-Level Architecture

Krikbuzz Live runs as a **single-origin Node.js service** (`server.ts`) combining:

- **HTTP & SPA Host:** Express serves REST endpoints under `/api`, serves the built Vite production bundle (`dist/`) in production (or mounts Vite dev middleware in non-production), and handles React client-side routing via SPA fallback.
- **WebSocket Gateway:** A native `ws` server upgrades requests on `/ws` using the same `http.Server` instance.
- **Background Simulator:** `DemoMatchSimulator` drives live match progression on a 4-second interval and automatically rotates completed matches.
- **External Backing Services:** PostgreSQL (Supabase) provides durable relational persistence and transactional locking; Redis provides cross-instance Pub/Sub fanout; Google Gemini (`@google/genai`) provides selective AI commentary and cricket Q&A.

```mermaid
flowchart TB
    Browser["Browser Client (React 19 + Vite SPA)"]

    subgraph NodeService["Single Node.js Process (server.ts)"]
        Express["Express App (server/app.ts)<br/>/api/* REST + Static/SPA"]
        WsHub["WebSocket Hub (server/ws/hub.ts)<br/>/ws Stream & Replay"]
        Simulator["DemoMatchSimulator<br/>(4s tick loop)"]
        AiLayer["AI Subsystem<br/>Classifier, Router, Budgets, Cache"]
        RedisBus["Redis Pub/Sub Adapter<br/>(server/redis/pubsub.ts)"]
    end

    PG[("PostgreSQL / Supabase<br/>Schema + Advisory Locks")]
    Redis[("Redis<br/>Pub/Sub Channels")]
    Gemini["Google Gemini API<br/>(@google/genai Interactions API)"]

    Browser -- "HTTPS REST (/api/*)" --> Express
    Browser <-- "WSS /ws?matchId&since" --> WsHub

    Express --> PG
    Express --> AiLayer
    Express --> RedisBus

    Simulator --> PG
    Simulator --> AiLayer
    Simulator --> RedisBus

    AiLayer --> PG
    AiLayer --> Gemini

    RedisBus <--> Redis
    RedisBus --> WsHub
```

---

## 2. Frontend Architecture

The frontend is a React 19 + TypeScript single-page application styled with Tailwind CSS v4 (`src/index.css`) using custom CSS design tokens (`--kb-canvas`, `--kb-surface`, `--kb-accent`, `--kb-hero-*`) supporting light and dark stadium themes.

### Module Responsibilities

| Module | Responsibility |
| --- | --- |
| `src/main.tsx` & `src/App.tsx` | Mounts the React tree inside a top-level `ErrorBoundary`, manages selected `matchId` synced with URL query/hash navigation, theme state, and authentication state. |
| `src/pages/MatchCentrePage.tsx` | Main responsive layout organizing the header, connection banner, scoreboard hero, desktop two-column split (`Live`/`Scorecard` + `Predict`/`Leaderboard`/`Chat`/`Match Q&A`), and mobile tab switcher. |
| `src/hooks/useAuth.ts` | Handles signup/login requests, decodes/stores JWT session via `src/services/authStorage.ts` (`localStorage`), and exposes logout and user role state. |
| `src/hooks/useMatchStream.ts` | Connects to `/ws?matchId=<id>&since=<seq>`, handles `match:snapshot`, `ball`, `replay:complete`, `commentary:added`, `prediction:settled`, `chat:message`, `demo:reset`, and `demo:rotated` events, and coordinates REST catch-up when reconnecting. |
| `src/hooks/useTheme.ts` | Persists light/dark mode preference and toggles `.dark` on the document root. |
| `src/services/api.ts` & `src/services/matchClient.ts` | Same-origin `fetch` wrappers attaching `Authorization: Bearer <token>`, normalizing `ApiClientError`, and loading matches, balls, commentary, predictions, leaderboard, chat, and Q&A. |
| `src/services/scorecard.ts` | Pure client-side reducer projecting ordered `DeliveryRecord[]` deliveries into per-innings batting tables, bowling figures, fall-of-wickets, and extras breakdowns. |
| `src/services/trajectory.ts` | Pure projection converting deliveries into over-by-over cumulative run worm series and wicket marker coordinates for `ScoreTrajectoryPanel`. |
| `src/components/*` | Presentational and interactive panels: `AppShell`, `AuthBar`, `MatchSelector`, `ConnectionBanner`, `MatchHeader`, `BallFeed`, `ScorecardPanel`, `ScoreTrajectoryPanel`, `PredictionsPanel`, `LeaderboardPanel`, `ChatPanel`, `MatchQaPanel`, `TeamBadge`, `DevDiagnosticsPanel`. |

### Client State & Real-Time Synchronization

- **Match Switching & Automatic Rotation:** On `demo:rotated`, `useMatchStream` appends or reloads the match list (`GET /api/matches`), automatically transitions clients following the completed match (or explicitly on rotation broadcast) to the newly active `nextMatch`, and resets stream replay cursors (`since = 0`).
- **Ordered Delivery Deduplication:** The client tracks the highest `seq` received in state so duplicate deliveries across WebSocket replay and REST fallback fetches are ignored cleanly.

---

## 3. Backend Architecture

### Startup & Request Lifecycle (`server.ts` & `server/app.ts`)

1. **Configuration Validation (`server/config/env.ts`):** `loadServerEnv()` parses and validates server, database, Redis, JWT, and AI settings. When `NODE_ENV === 'production'`, `requireRedisUrl(env)` enforces that `REDIS_URL` is configured.
2. **Express Middleware Stack (`server/app.ts`):**
   - `app.set('trust proxy', 1)` for accurate reverse-proxy protocol/IP resolution behind Render.
   - `express.json({ limit: '64kb' })` to bound incoming JSON payload size.
   - REST routers mounted under `/api` via `server/routes/index.ts`.
   - Global `errorHandler` (`server/middleware/errorHandler.ts`) converting `AppError`, validation failures, and unexpected exceptions into `{ error: { code, message } }`.
3. **Static & SPA Serving (`server.ts`):**
   - In **development**, Vite runs in `middlewareMode: true` (`ws: false`) so `wsHub` retains exclusive control over WebSocket upgrades on `/ws`.
   - In **production**, `express.static(distDir)` serves compiled assets and a catch-all `app.get('*')` serves `dist/index.html` for client routes while passing `/api/*` and `/ws` through as `404` if unmatched.
4. **Infrastructure Bootstrap (`server.ts`):**
   - Starts `httpServer` on `0.0.0.0:${PORT}`.
   - Starts `redisBus.start()` (non-blocking if Redis fails in dev).
   - Runs `runMigrations(pool)`, resolves or rotates the active demo match, prunes excess completed demo matches, initializes `DemoMatchSimulator`, restores state from PostgreSQL, and begins ticking if the match is live.
5. **Graceful Shutdown (`SIGINT` / `SIGTERM`):** Stops the simulator timer, closes Redis publisher/subscriber connections, closes the WebSocket hub, closes the HTTP server, and drains the PostgreSQL pool.

### Route & Service Layering

- **Routes (`server/routes/`):** `health.ts`, `auth.ts`, `matches.ts`, `predictions.ts`, `chat.ts`, `ai.ts`. Validate params/body, enforce auth (`requireAuth`, `requireAdmin`), delegate to domain services, and publish domain events via `redisBus`.
- **Shared Contracts (`shared/contracts.ts`, `shared/constants.ts`):** Single source of truth for REST request/response DTOs, WebSocket message unions, AI event/fallback types, prediction scoring constants, and budget defaults.

---

## 4. Database Architecture

PostgreSQL (deployed on Supabase) is accessed through a pooled `pg.Pool` (`server/db/pool.ts`, `max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 10000`) with automatic TLS resolution (`DATABASE_SSL=auto`). Versioned SQL migrations live in `server/db/migrations/` (`001` through `005`) and are tracked in `schema_migrations`.

### Entity-Relationship Diagram

```mermaid
erDiagram
    users {
        uuid id PK
        text email UK
        text name
        text password_hash
        text role
        timestamptz created_at
        timestamptz updated_at
    }

    matches {
        text id PK
        text title
        text status
        text team_home
        text team_away
        integer format_overs
        smallint current_innings
        text batting_team
        text bowling_team
        integer runs
        smallint wickets
        integer legal_balls
        integer target_runs
        integer last_seq
        text result_summary
        jsonb state_json
        timestamptz created_at
        timestamptz updated_at
    }

    deliveries {
        bigserial id PK
        text match_id FK
        integer seq
        smallint innings
        integer over_number
        smallint ball_in_over
        boolean is_legal
        text batter_name
        text bowler_name
        smallint batter_runs
        text extra_type
        smallint extra_runs
        smallint total_runs
        boolean is_wicket
        text wicket_type
        text short_summary
        timestamptz created_at
    }

    delivery_commentary {
        bigserial id PK
        text match_id FK
        integer seq FK
        text commentary
        text source
        text model
        timestamptz created_at
    }

    predictions {
        bigserial id PK
        text match_id FK
        uuid user_id FK
        smallint innings
        integer over_number
        text bucket
        text status
        integer actual_runs
        text actual_bucket
        integer points_awarded
        timestamptz created_at
        timestamptz settled_at
    }

    chat_messages {
        bigserial id PK
        text match_id FK
        uuid user_id FK
        text user_name
        text body
        timestamptz created_at
    }

    ai_request_log {
        bigserial id PK
        date usage_date
        text match_id FK
        text feature
        text event_key
        text event_type
        text model
        text status
        integer input_tokens
        integer output_tokens
        integer thought_tokens
        integer latency_ms
        text error_code
        smallint is_fallback
        smallint attempt_number
        timestamptz created_at
        timestamptz completed_at
    }

    ai_fallback_daily {
        date usage_date PK
        text feature PK
        text match_id PK
        text reason PK
        integer count
        timestamptz updated_at
    }

    matches ||--o{ deliveries : "has balls (CASCADE)"
    deliveries ||--o| delivery_commentary : "has commentary (CASCADE)"
    matches ||--o{ predictions : "has over picks (CASCADE)"
    users ||--o{ predictions : "submits (CASCADE)"
    matches ||--o{ chat_messages : "has messages (CASCADE)"
    users ||--o{ chat_messages : "authors (CASCADE)"
    matches |o--o{ ai_request_log : "logs AI calls (SET NULL)"
```

### Schema & Integrity Highlights

- **Ordered Deliveries:** `deliveries` enforces `UNIQUE (match_id, seq)` and `is_legal` / non-negative run checks, with ascending and descending `(match_id, seq)` indexes for replay and tail reads.
- **Cascading Commentary:** `delivery_commentary` uses a composite foreign key `(match_id, seq) REFERENCES deliveries(match_id, seq) ON DELETE CASCADE` and `UNIQUE (match_id, seq)`, allowing safe `ON CONFLICT DO NOTHING` deterministic writes followed by conditional `WHERE source = 'fallback'` AI upgrades.
- **One Prediction Per Over Per User:** `predictions` enforces `UNIQUE (user_id, match_id, innings, over_number)` and a strict `CHECK` constraint linking `status` (`pending`, `won`, `lost`, `void`), `actual_runs`, `actual_bucket`, `points_awarded` (`0` or `10`), and `settled_at`.
- **Retained AI Telemetry Across Demo Prunes:** `ai_request_log.match_id` references `matches(id) ON DELETE SET NULL`, and `ai_fallback_daily` uses a text `match_id` key without cascade deletion so daily Gemini quota tracking cannot be reset by deleting old demo matches.
- **Idempotency & Budget Locking:** `ai_request_log` uses a partial unique index `uq_ai_request_log_event_key ON (event_key) WHERE event_key IS NOT NULL` to prevent duplicate commentary generation for the same match/ball/attempt.

---

## 5. Match Simulator and Lifecycle

### Deterministic State Engine (`server/services/match/scoring.ts`)

Each match snapshot (`MatchState`) stores teams, `formatOvers` (default `10`), `currentInnings` (`1` or `2`), `runs`, `wickets`, `legalBalls`, `targetRuns`, `lastSeq`, `resultSummary`, active striker/non-striker, current bowler, and complete `batterStats` / `bowlerStats` inside `matches.state_json`.

- `applyDelivery(state, input)` advances the match state atomically:
  - Increments `lastSeq` and appends legal balls (`isLegal = extraType !== 'wide' && extraType !== 'no_ball'`).
  - Updates batter runs, balls faced, fours/sixes, and bowler balls, runs conceded, and wickets (credited to bowler on `bowled`, `caught`, `lbw`, `stumped`).
  - Rotates strike on odd runs and at end of legal 6-ball overs.
  - Transitions from Innings 1 to Innings 2 (`targetRuns = runs + 1`) when `legalBalls >= formatOvers * 6` or `wickets >= 10`.
  - Marks `status = 'completed'` with a formatted `resultSummary` when chasing target is reached, Innings 2 completes, or both sides finish tied.

### Simulation Cadence (`server/services/simulator/`)

- `DemoMatchSimulator` schedules a `setTimeout` loop every `4000 ms` (`SIMULATOR_INTERVAL_MS`).
- Each tick calls `generateNextDelivery(state)` (`deliveryGenerator.ts`), choosing realistic outcomes weighted by phase and extra probabilities, persisting the delivery and settling any completed over within a single PostgreSQL transaction (`recordDelivery()`).
- Immediately emits:
  1. `ball` event (`WsBallPayload`) to `redisBus.publishBall(...)`,
  2. `prediction:settled` events (`WsPredictionSettledPayload`) for any settled predictions in that over, and
  3. Immediate deterministic commentary (`source: 'fallback'`) + asynchronous selective Gemini upgrade (`source: 'gemini'`).

### Demo Identification, Rotation & Retention (`server/services/match/repository.ts`)

- **Strict Demo Identification:** Demo matches are identified strictly by ID pattern (`isDemoMatchId(id, baseId)` matching exact `base` or `^base-(\d+|\d{10,}-[a-f0-9]{4,8})$`), never by team name heuristics.
- **6-Fixture Rotation Pool:** `DEMO_FIXTURES` defines 6 distinct franchise-style matchups with squads (`IND vs AUS`, `ENG vs SA`, `NZ vs PAK`, `WI vs SL`, `BAN vs AFG`, `IRE vs ZIM`). When the active match completes, `rotateCompletedDemoMatch()` selects the next fixture, creates a fresh `demo-<timestamp>-<4hex>` match row, broadcasts `demo:rotated` (carrying both `completedMatchId` and `nextMatch`), and switches the simulator to the new match.
- **Retention Policy (1 Active + Max 2 Completed):** Under `pg_advisory_xact_lock`, `pruneCompletedDemoMatches()` keeps **at most `MAX_RETAINED_COMPLETED_DEMO_MATCHES = 2`** completed demo matches ordered by `updated_at DESC, created_at DESC`, deleting all older completed demo matches (`deliveries`, `delivery_commentary`, `predictions`, `chat_messages` cascade automatically; `ai_request_log.match_id` becomes `NULL`). Non-demo matches are never pruned.

---

## 6. Real-Time Communication

### WebSocket Hub (`server/ws/hub.ts`)

Clients connect to `/ws?matchId=<id>&since=<seq>`. The server enforces:
- Maximum incoming payload size (`16 KB`),
- Outbound backpressure limit (`MAX_WS_BUFFERED_BYTES = 1 MB` per socket),
- 30-second ping/pong heartbeat interval (`HEARTBEAT_INTERVAL_MS = 30000`) plus application-level `system:ping` / `system:pong`.

### Race-Free Replay Protocol

When a socket connects with `?matchId=M&since=S`:
1. The socket registers on `M` with `replaying = true` and an empty `buffer: Map<number, BufferedBall>` (`MAX_WS_REPLAY_BUFFER = 500`) so live ticks arriving during DB replay are captured rather than dropped.
2. The hub sends `system:connected` and `match:snapshot` (`MatchState`).
3. If `S >= 0`, the hub pages `deliveries` from PostgreSQL (`seq > S`, up to `500` rows per page, max `20` pages = `10,000` balls) and sends `ball` events alongside matching commentary when stored.
4. The hub flushes `buffer` sorted by ascending `seq`, skipping any `seq <= lastSentSeq`, clears `replaying = false`, and emits `replay:complete` (`{ matchId, fromSeq, toSeq, replayedCount, bufferedFlushedCount }`).

### Ball Update Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    participant Sim as DemoMatchSimulator
    participant PG as PostgreSQL
    participant AI as Commentary Pipeline
    participant Gemini as Gemini API
    participant Redis as Redis Pub/Sub
    participant Hub as WebSocket Hub
    participant Client as Browser (useMatchStream)

    Sim->>PG: BEGIN TX: INSERT deliveries, UPDATE matches, settleOverPredictions()
    PG-->>Sim: COMMIT (DeliveryRecord + WsPredictionSettledPayload[])

    Sim->>AI: Build instant deterministic commentary (seq)
    AI->>PG: INSERT delivery_commentary (source='fallback', ON CONFLICT DO NOTHING)
    Sim->>Redis: PUBLISH krikbuzz:match:ball:{matchId} (eventId, ball)
    Sim->>Redis: PUBLISH krikbuzz:match:commentary:{matchId} (source='fallback')
    opt Over completed & predictions settled
        Sim->>Redis: PUBLISH krikbuzz:match:prediction:{matchId} (settled events)
    end

    Redis-->>Hub: Message delivered to all subscribed Node instances
    Hub->>Hub: Deduplicate eventId (FIFO Set max 2000)
    Hub-->>Client: WS send { type: "ball", payload }
    Hub-->>Client: WS send { type: "commentary:added", payload (fallback) }

    par Selective Async AI Upgrade (non-blocking)
        AI->>PG: Reserve budget slot (advisory lock) + INSERT ai_request_log
        AI->>Gemini: ai.interactions.create (8s timeout, no SDK retry)
        Gemini-->>AI: Generated commentary text
        AI->>PG: UPDATE delivery_commentary SET commentary=..., source='gemini' WHERE source='fallback'
        AI->>Redis: PUBLISH krikbuzz:match:commentary:{matchId} (source='gemini')
        Redis-->>Hub: Cross-instance fanout
        Hub-->>Client: WS send { type: "commentary:added", payload (gemini upgrade) }
    end
```

### Redis Pub/Sub & Degraded Mode (`server/redis/`)

- Uses two dedicated `node-redis` connections (`publisher` and `subscriber`) across six channel patterns:
  - `krikbuzz:match:ball:<matchId>`
  - `krikbuzz:match:chat:<matchId>`
  - `krikbuzz:match:prediction:<matchId>`
  - `krikbuzz:match:commentary:<matchId>`
  - `krikbuzz:demo:reset`
  - `krikbuzz:demo:rotated`
- Each `createRedisPubSub` instance tags events with a unique `instanceId` and `eventId`, maintaining a FIFO `Set` (`maxRecentKeys = 2000`) to avoid duplicate processing.
- **Graceful Degradation:** If Redis is unreachable, or if an internal-only Render hostname (`red-*` without a domain) fails DNS resolution (`ENOTFOUND`), `server/redis/index.ts` stops the reconnect loop, logs a single diagnostic hint, marks `degraded: true` in `GET /api/realtime/status`, and delivers messages locally through `wsHub` so single-instance operation remains uninterrupted.

---

## 7. AI Architecture

The AI subsystem (`server/services/ai/`) separates **deterministic domain logic** from **budgeted Gemini calls** using `@google/genai` (`ai.interactions.create(..., { store: false })`) with hidden SDK retries disabled (`apiClientAttempts: 1`, `interactionsRetry: { strategy: 'none' }`) and an 8-second request timeout (`AI_REQUEST_TIMEOUT_MS = 8000`).

### Match Q&A Routing Flowchart

```mermaid
flowchart TD
    Start["POST /api/matches/:id/qa (JWT Required)"] --> RateLimit{"QaRateLimiter<br/>5 req / 30s per user"}
    RateLimit -- "Exceeded" --> Err429["429 RATE_LIMITED"]
    RateLimit -- "Allowed" --> LoadCtx["Load MatchState & Recent Deliveries"]

    LoadCtx --> Classify["classifyQaQuestion(question)<br/>(server/services/ai/classifier.ts)"]

    Classify -- "GREETING" --> DetGreet["Deterministic Greeting<br/>(0 Gemini calls)"]
    Classify -- "OUT_OF_SCOPE" --> DetScope["Deterministic Cricket Scope Notice<br/>(0 Gemini calls)"]
    Classify -- "MATCH_FACTUAL" --> FactLookup{"answerQuestionDeterministically()<br/>matched?"}
    FactLookup -- "Yes" --> DetFact["Deterministic Live Match Answer<br/>(0 Gemini calls)"]
    FactLookup -- "No" --> CacheCheck

    Classify -- "CRICKET_GENERAL" --> Router
    Classify -- "MATCH_ANALYSIS" --> CacheCheck

    CacheCheck{"MatchQaCache Hit?<br/>Fingerprint: match+question+score+seq"}
    CacheCheck -- "Hit (5m TTL)" --> CachedResp["Return Cached Answer (cached: true)"]
    CacheCheck -- "Miss" --> Router["executeWithModelFallback()<br/>[primary, ...fallbackModels]"]

    Router --> Loop{"Next Candidate Model<br/>(attempt <= AI_MAX_FALLBACK_ATTEMPTS)"}
    Loop -- "Model in Cooldown?" --> SkipCooldown["Skip Cooldown Model"] --> Loop
    Loop -- "Ready" --> Budget{"Reserve PG Budget Slot<br/>(pg_advisory_xact_lock)"}
    Budget -- "Daily / Match Limit Hit" --> RecordFallback["Increment ai_fallback_daily<br/>Return Deterministic Fallback"]
    Budget -- "Reserved" --> CallGemini["Gemini Interactions API (8s timeout)"]

    CallGemini -- "Success" --> LogOk["UPDATE ai_request_log (ok)<br/>Store in MatchQaCache (if match-scoped)"] --> RespGemini["200 OK (source: gemini)"]
    CallGemini -- "Retryable (429/404/5xx/timeout)" --> RecordCooldown["Record Model Failure Streak / Cooldown"] --> Loop
    CallGemini -- "Exhausted / Fatal Error" --> RecordFallback
```

### Commentary Pipeline (`policy.ts` + `service.ts`)

1. **Always-On Deterministic Base:** Every ball immediately creates deterministic commentary (`buildFallbackCommentary`) persisted with `ON CONFLICT DO NOTHING` and broadcast immediately.
2. **Selective Upgrade Policy (`evaluateCommentaryPolicy`):**
   - **High Priority** (bypasses `AI_MIN_INTERVAL_MS` cooldown): `match_complete`, `innings_end`, `wicket`, `milestone` (50, 100, 150 runs).
   - **Standard Priority** (respects `AI_MIN_INTERVAL_MS`, default `10000 ms`): `six`, `four`, and optional `over_summary` (enabled only when `AI_OVER_SUMMARIES_ENABLED=true`).
   - **Quiet Balls:** Dot balls, singles, doubles, threes, and routine extras skip Gemini entirely to preserve quota.
3. **In-Place Replacement:** When Gemini succeeds, `upgradeDeliveryCommentary()` updates the existing row `WHERE match_id = $1 AND seq = $2 AND source = 'fallback'` and emits a `commentary:added` event with `source: 'gemini'`.

### Budget Governance & Model Cooldowns (`budget.ts`, `availability.ts`, `prompts.ts`)

- **Atomic Daily Quotas (`pg_advisory_xact_lock`):** Before each Gemini HTTP attempt, `reserveAiBudget()` acquires `pg_advisory_xact_lock(hashtext('krikbuzz:ai_budget:' || usageDate))` and verifies:
  - Per-match limits (`AI_MAX_COMMENTARY_PER_MATCH=30`, `AI_MAX_QA_PER_MATCH=15`),
  - Feature daily limits (`AI_MAX_DAILY_COMMENTARY_REQUESTS=100`, `AI_MAX_DAILY_QA_REQUESTS=200`),
  - Global daily cap (`AI_MAX_DAILY_REQUESTS=400`).
- **Model Availability Tracker (`AiModelAvailabilityTracker`):** Tracks consecutive failures per model in memory and applies temporary cooldowns (`429`/quota after 2 failures -> 15 min or `Retry-After`; `404` model not found after 2 failures -> 10 min; transient `5xx`/timeouts after 3 failures -> 5 min).
- **Prompt-Injection Isolation (`prompts.ts`):** User Q&A input is sanitized, length-capped (`300` chars), and wrapped inside `<user_question>...</user_question>` tags with explicit system instructions to treat tag contents strictly as untrusted user input.

---

## 8. Predictions and Leaderboard

- **Prediction Submission (`POST /api/matches/:id/predictions`):**
  - Authenticated users pick an upcoming over (`innings` `1|2`, 1-based `overNumber`, `bucket` in `'0-5' | '6-10' | '11+'`).
  - `predictions/repository.ts` runs inside a PostgreSQL transaction validating that the match is not completed, the target over is in the future (or current unstarted/unfinished rules per `innings` / `legalBalls`), and no duplicate prediction exists (`UNIQUE (user_id, match_id, innings, over_number)` -> `409 DUPLICATE_PREDICTION`).
- **Automatic Settlement (`settleOverPredictions`):**
  - Triggered inside `recordDelivery()` whenever the 6th legal ball of an over is bowled (or when an innings ends before completing an over).
  - Sums `total_runs` from `deliveries` for `(match_id, innings, over_number)` (where `deliveries.over_number` is 0-based `overNumber - 1`), computes `actual_bucket` (`<= 5` -> `'0-5'`, `<= 10` -> `'6-10'`, else `'11+'`), sets `status = 'won' | 'lost'`, awards `10` points on win, and emits `prediction:settled` events.
- **Leaderboard (`GET /api/matches/:id/leaderboard`):**
  - Aggregates `predictions` joined with `users`, ranked by `SUM(points_awarded) DESC`, `COUNT(*) FILTER (WHERE status IN ('won', 'lost')) DESC`, `COUNT(*) FILTER (WHERE status = 'won') DESC`, and `MIN(created_at) ASC`.

---

## 9. Fan Chat

- **Persistence & Pagination (`GET /api/matches/:id/chat`):** Cursor-based pagination via `beforeId` and `limit` (1–100, default 50) ordered chronologically for UI display while indexed descending on `(match_id, id DESC)`.
- **Moderation (`server/services/chat/moderation.ts`):** Normalizes whitespace, enforces non-empty text up to `300` characters, and rejects blocked profanity/slurs before persistence.
- **Rate Limiting (`server/services/chat/rateLimit.ts`):** In-memory sliding-window `ChatRateLimiter` limiting authenticated users to `5` messages per `10` seconds (`10000 ms`), returning `429 RATE_LIMITED` when exceeded.
- **Real-Time Delivery:** Persisted messages are published via `redisBus.publishChat(matchId, message)` and broadcast to connected WebSocket clients subscribed to `matchId`.

---

## 10. Security and Reliability

- **Authentication & Authorization (`server/auth/`):**
  - Passwords hashed with `bcryptjs` (`SALT_ROUNDS = 10`, minimum 8 characters enforced on signup).
  - Public `POST /api/auth/signup` ignores/rejects client-supplied role properties and always creates `'fan'` accounts; admin privileges can only be granted via PostgreSQL or `npm run admin:promote`.
  - HS256 JWTs signed via `jsonwebtoken` with server-validated `JWT_SECRET` (minimum 32 characters); `requireAuth` and `requireAdmin` protect write and admin endpoints.
- **Database Security:**
  - All SQL queries use parameterized `$1, $2, ...` placeholders via `pg`.
  - Row-Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) with explicit deny-all `public` policies is enabled on all application tables so Supabase client keys cannot access tables directly outside the Express backend.
- **Input, Payload & Backpressure Controls:**
  - `64 KB` JSON request limit (`server/app.ts`), `16 KB` WS frame limit, `1 MB` WS outbound send buffer cap, and strict query pagination bounds (`max 500` balls/commentary per fetch, `max 100` leaderboard/chat rows).
- **Resilience Under Failure:**
  - Startup keeps `/api/health` responding even if initial simulator bootstrap logs a DB startup warning.
  - Redis unavailability in development degrades gracefully to local WebSocket delivery.
  - Gemini errors, timeouts, or exhausted budgets fall back to deterministic commentary/answers without failing match updates or returning `500`s to Q&A users.

---

## 11. Deployment Architecture

Krikbuzz Live is deployed as a **single Render Web Service** connected to **Supabase PostgreSQL** and **Redis**.

```mermaid
flowchart LR
    Users["End Users (Web / Mobile Browsers)"]
    subgraph Render["Render Platform"]
        WebSvc["Render Web Service (Node.js 22+)<br/>Build: npm ci --include=optional && npm run build<br/>Start: npm start (NODE_ENV=production node server.ts)<br/>Binds: 0.0.0.0:$PORT"]
        RenderRedis[("Render Key Value / Redis<br/>(Private Network URL via REDIS_URL)")]
    end
    Supabase[("Supabase PostgreSQL<br/>TLS via DATABASE_SSL=auto")]
    GeminiCloud["Google Gemini API<br/>(HTTPS + Server-Side GEMINI_API_KEY)"]

    Users <-- "HTTPS + WSS (Single Origin)" --> WebSvc
    WebSvc <-- "TLS SQL / Advisory Locks" --> Supabase
    WebSvc <-- "Private Redis Pub/Sub" --> RenderRedis
    WebSvc -- "Server-Side AI Calls" --> GeminiCloud
```

### Production Build & Runtime Behavior

1. **Dependency Installation:** `package-lock.json` includes Linux optional native dependencies (`@tailwindcss/oxide`, `lightningcss`, `@rolldown/binding`, `@typescript/typescript` bindings) so `npm ci --include=optional` succeeds cleanly on Render's Linux build environment.
2. **Build (`npm run build`):** Vite bundles the React frontend into `dist/` (and copies `src/assets` if present).
3. **Runtime (`npm start`):** Launches `NODE_ENV=production node server.ts`. Express validates `REDIS_URL`, serves static assets from `dist/`, handles SPA routes (`*` excluding `/api` and `/ws`), runs database migrations, starts WebSockets on `/ws`, and runs `DemoMatchSimulator` inside the same process.
