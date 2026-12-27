# API Contract — Krikbuzz Live

All endpoints share one public origin. REST lives under `/api/*`; WebSockets live at `/ws`.

Status legend:
- **Implemented (Stage 0/1)** — active now
- **Planned (Stage N)** — contract reserved; do not implement until that stage

---

## Conventions

- Request/response bodies use `application/json` (UTF-8).
- Errors return:
  ```json
  {
    "error": {
      "code": "STRING_CODE",
      "message": "Human-readable message"
    }
  }
  ```
- Raw database errors, connection details, and stack traces are never returned to clients (in any environment).
- Protected routes require `Authorization: Bearer <token>`. Unauthenticated requests return `401`; insufficient role returns `403`.
- Never invent new endpoints or change shapes without updating this document.

---

## REST Endpoints

### Health (Implemented — Stage 0)

#### `GET /api/health`
- **Auth:** Public
- **Response `200 OK`:** exact body
  ```json
  {"status":"ok"}
  ```

---

### Authentication (Implemented — Stage 1)

#### `POST /api/auth/signup`
- **Auth:** Public (ALWAYS creates role `'fan'`; any client-supplied `role` field is ignored)
- **Body:** `{ "email": string, "password": string, "name": string }`
  - `email` normalized (`trim().toLowerCase()`), validated.
  - `password` length `8..128`, stored as bcrypt hash.
  - `name` trimmed, length `1..100`.
- **Response `201 Created`:**
  ```json
  {
    "token": "<signed HS256 JWT>",
    "user": {
      "id": "<uuid>",
      "email": "fan@example.com",
      "name": "Fan User",
      "role": "fan",
      "createdAt": "...",
      "updatedAt": "..."
    }
  }
  ```
- **Errors:** `400 INVALID_EMAIL | INVALID_PASSWORD | INVALID_NAME`, `409 EMAIL_TAKEN`, `500 AUTH_MISCONFIGURED`

#### `POST /api/auth/login`
- **Auth:** Public
- **Body:** `{ "email": string, "password": string }`
- **Response `200 OK`:** `{ "token": string, "user": PublicUser }`
- **Errors:** `400 INVALID_EMAIL`, `401 INVALID_CREDENTIALS`, `500 AUTH_MISCONFIGURED`

*(Password hashes are never returned by any endpoint. Self-promotion endpoints do not exist; admin promotion is CLI-only via `npm run admin:promote -- <email>`.)*

---

### Matches & Ball History (Implemented — Stage 1)

#### `GET /api/matches`
- **Auth:** Public
- **Response `200 OK`:**
  ```json
  {
    "matches": [
      {
        "id": "demo",
        "title": "Royal Strikers vs Coastal Titans",
        "status": "live",
        "teamHome": "Royal Strikers",
        "teamAway": "Coastal Titans",
        "formatOvers": 20,
        "currentInnings": 1,
        "battingTeam": "Royal Strikers",
        "bowlingTeam": "Coastal Titans",
        "runs": 0,
        "wickets": 0,
        "legalBalls": 0,
        "oversDisplay": "0.0",
        "runRate": 0,
        "targetRuns": null,
        "seq": 0,
        "strikerName": "A. Sharma",
        "nonStrikerName": "R. Verma",
        "bowlerName": "A. Das",
        "resultSummary": null,
        "createdAt": "...",
        "updatedAt": "..."
      }
    ]
  }
  ```

#### `GET /api/matches/:id/balls?since=<seq>`
- **Auth:** Public
- **Query:** `since` (optional non-negative integer; defaults to `0`).
- **Response `200 OK`:**
  ```json
  {
    "balls": [
      {
        "id": 1,
        "matchId": "demo",
        "seq": 1,
        "innings": 1,
        "overNumber": 0,
        "ballInOver": 1,
        "isLegal": true,
        "batterName": "A. Sharma",
        "bowlerName": "A. Das",
        "batterRuns": 4,
        "extraType": null,
        "extraRuns": 0,
        "totalRuns": 4,
        "isWicket": false,
        "wicketType": null,
        "shortSummary": "0.1 A. Das to A. Sharma: FOUR",
        "createdAt": "..."
      }
    ]
  }
  ```
- **Ordering:** Strictly `seq > since` ordered ascending by `seq`, capped at `500` rows per request.
- **Errors:** `400 INVALID_MATCH_ID | INVALID_SINCE`, `404 MATCH_NOT_FOUND`

#### `POST /api/matches/:id/simulate`
- **Auth:** Required (`Authorization: Bearer <token>`) + **Role: `admin`**
- **Behavior:** Generates and persists exactly one delivery using the same scoring engine and transactional repository path as the automatic simulator.
- **Response `201 Created`:** `{ "match": MatchSnapshot, "ball": DeliveryRecord }`
- **Errors:** `400 INVALID_MATCH_ID`, `401 UNAUTHORIZED | INVALID_TOKEN`, `403 FORBIDDEN`, `404 MATCH_NOT_FOUND`, `409 MATCH_COMPLETED`

---

### Realtime Coordination Status (Implemented — Stage 2)

#### `GET /api/realtime/status`
- **Auth:** Public (returns **no** URLs, credentials, or internal hostnames)
- **Response `200 OK`:**
  ```json
  {
    "configured": true,
    "status": "connected",
    "publisherConnected": true,
    "subscriberConnected": true,
    "crossInstanceReady": true,
    "degraded": false,
    "instanceId": "<uuid>",
    "lastErrorCode": null,
    "diagnosticHint": null
  }
  ```

### Development-Only Demo Match Replacement

#### `POST /api/dev/demo-match/reset`
- **Availability:** Mounted strictly when `NODE_ENV !== "production"` (returns `404` in production).
- **Behavior:** Stops active demo simulator, transactionally deletes previous demo match(es) and deliveries matching `isDemoMatchId()`, creates one fresh demo match at `seq = 0`, starts one new simulator, and emits `demo:reset`. Unrelated matches and users are never touched.
- **Response `201 Created`:** `{ "match": MatchSnapshot, "deletedMatchIds": string[], "deletedDeliveriesCount": number }`

---

### Predictions, Leaderboard & Fan Chat (Implemented — Stage 3)

#### `GET /api/matches/:id/predictions/me`
- **Auth:** Required (`Authorization: Bearer <token>`)
- **Response `200 OK`:** `{ "matchId": string, "predictions": PredictionRecord[] }` (ordered by `innings ASC, overNumber ASC`).
- **Errors:** `400 INVALID_MATCH_ID`, `401 UNAUTHORIZED | INVALID_TOKEN`, `404 MATCH_NOT_FOUND`

#### `POST /api/matches/:id/predictions`
- **Auth:** Required (`Authorization: Bearer <token>`)
- **Body:** `{ "innings": 1 | 2, "overNumber": number (1-based), "bucket": "0-5" | "6-10" | "11+" }`
  - Client-supplied `userId`, `status`, and `pointsAwarded` are ignored.
  - Locked server-side inside `FOR UPDATE` match transaction if match is completed, innings already passed, `legalBalls > (overNumber - 1) * 6`, or any delivery (including wide/no-ball) exists for that over.
- **Response `201 Created`:** `{ "prediction": PredictionRecord }`
- **Errors:** `400 INVALID_MATCH_ID | INVALID_INNINGS | INVALID_OVER_NUMBER | INVALID_BUCKET`, `401`, `404 MATCH_NOT_FOUND`, `409 MATCH_COMPLETED | OVER_LOCKED | DUPLICATE_PREDICTION`

#### `GET /api/matches/:id/leaderboard?limit=<1..100>&offset=<0..10000>`
- **Auth:** Public
- **Response `200 OK`:** `{ "matchId": string, "entries": LeaderboardEntry[], "total": number }`
  - Computed directly from persisted `won`/`lost` predictions joined with `users`. Uses competition `RANK()` over `(points DESC, won DESC, totalSettled ASC)` with alphabetical/userId secondary sort. Voided predictions are excluded from W/L and accuracy.
- **Errors:** `400 INVALID_MATCH_ID | INVALID_QUERY`, `404 MATCH_NOT_FOUND`

#### `GET /api/matches/:id/chat?beforeId=<n>&limit=<1..100>`
- **Auth:** Public
- **Response `200 OK`:** `{ "matchId": string, "messages": ChatMessage[], "hasMore": boolean }` (ordered oldest to newest).
- **Errors:** `400 INVALID_MATCH_ID | INVALID_QUERY`, `404 MATCH_NOT_FOUND`

#### `POST /api/matches/:id/chat`
- **Auth:** Required (`Authorization: Bearer <token>`)
- **Body:** `{ "body": string }` (`1..300` chars after whitespace normalization; control chars, unsafe URI schemes, `>2` URLs, and blocked terms rejected).
  - Author identity (`userId`, `name`) is taken strictly from the authenticated DB user.
  - Per-user rate limit: max `5` messages / `10s`, min `1s` interval, duplicate text guard (`429 RATE_LIMITED` with `Retry-After`).
- **Response `201 Created`:** `{ "message": ChatMessage }`
- **Errors:** `400 INVALID_MATCH_ID | INVALID_MESSAGE | MESSAGE_TOO_LONG | MESSAGE_BLOCKED`, `401`, `404 MATCH_NOT_FOUND`, `429 RATE_LIMITED`

### AI Commentary & Grounded Match Q&A (Implemented — Stage 4)

#### `GET /api/matches/:id/commentary?since=<seq>`
- **Auth:** Public
- **Query:** `since` (optional non-negative integer; defaults to `0`).
- **Response `200 OK`:**
  ```json
  {
    "matchId": "demo",
    "commentary": [
      {
        "id": 1,
        "matchId": "demo",
        "seq": 1,
        "commentary": "A. Das bowls full and A. Sharma punches a crisp four.",
        "source": "gemini",
        "model": "gemini-helium",
        "createdAt": "..."
      }
    ]
  }
  ```
- **Ordering:** Strictly `seq > since` ordered ascending by `seq`, capped at `500` rows.
- **Errors:** `400 INVALID_MATCH_ID | INVALID_SINCE`, `404 MATCH_NOT_FOUND`

#### `POST /api/matches/:id/qa`
- **Auth:** Required (`Authorization: Bearer <token>`)
- **Rate limit:** Per-user sliding window (`5` requests / `30s`; returns `429 RATE_LIMITED` with `Retry-After`).
- **Body:** `{ "question": string }` (`1..240` chars after whitespace normalization; control chars rejected).
- **Grounding:** Match-isolated PostgreSQL context (`match`, `batters`, `bowlers`, `lastWicket`, up to 12 `recentDeliveries`). Deterministic factual responder answers simple score/batter/bowler/runs-required/overs-remaining/wicket/result queries (**0 Gemini calls**). Open-ended queries check the state-fingerprinted cache (invalidated on `status|innings|runs/wickets|legalBalls|seq` change), then reserve a shared PostgreSQL budget slot before calling Gemini Flash (`gemini-helium`, `max_output_tokens: 256`, `store: false`, `<user_question>` delimiter) with graceful fallback on exhaustion or error.
- **Response `200 OK`:** `{ "answer": string, "source": "gemini" | "fallback", "groundedSeq": number, "cached"?: boolean }`
- **Errors:** `400 INVALID_MATCH_ID | INVALID_QUESTION | QUESTION_TOO_LONG`, `401 UNAUTHORIZED | INVALID_TOKEN`, `404 MATCH_NOT_FOUND`, `429 RATE_LIMITED`

#### `GET /api/admin/ai/usage?matchId=<id>`
- **Auth:** Required (`Authorization: Bearer <token>`) + **Role: `admin`** (`401` unauthenticated, `403` non-admin).
- **Query:** `matchId` (optional match identifier for per-match request counts).
- **Response `200 OK`:** Safe, credential-free `AiUsageStatusResponse` including `usageDate`, `disclaimer` (stating counters are app-tracked only, not Google's official quota), configured primary and fallback model lists (`commentaryModel`, `commentaryFallbackModels`, `qaModel`, `qaFallbackModels`, `maxFallbackAttempts`), `sdkRetryMode` (`disabled_per_attempt`), budgets, today's request/token counts (`commentary` & `qa`), fallback router counters (`fallbackAttempts`, `fallbackSucceeded`, `failedAttempts`, `byModel`), optional `match` counts, separate non-AI `fallbacksToday` counts, and in-memory per-`(feature, model)` cooldown diagnostics (`modelAvailability`).
- **Errors:** `400 INVALID_MATCH_ID`, `401 UNAUTHORIZED | INVALID_TOKEN`, `403 FORBIDDEN`

---

## WebSocket Contract (`/ws`)

Connection URL: `/ws?matchId=<id>&since=<seq>`
- `matchId`: optional (defaults to the current demo match ID). Validated against `/^[a-zA-Z0-9_-]{1,64}$/`.
- `since`: optional non-negative integer (defaults to `0`). Only deliveries with `seq > since` are replayed from PostgreSQL.
- Invalid parameters or unknown matches send `system:error` and close with code `1008`.
- Replay buffer overflow closes cleanly with code `1013` so clients reconnect and recover from PostgreSQL.

### Implemented Events (Stages 0–4)

| Direction | Event `type` | Payload / Top-Level Fields | Description |
| --- | --- | --- | --- |
| Server → Client | `system:connected` | `{ matchId, stage, message, since?, latestSeq?, matchStatus? }` | Sent on socket open after validating match. |
| Server → Client | `match:snapshot` | `MatchSnapshot` | Authoritative match state at subscribe/resync time. |
| Server → Client | `ball` | Top-level `seq: number`, payload `{ ball: DeliveryRecord, match?: MatchSnapshot }` | Replayed (from PostgreSQL) or live committed delivery (via Redis Pub/Sub). |
| Server → Client | `replay:complete` | `{ matchId, fromSeq, toSeq, replayedCount, bufferedFlushedCount }` | Marks transition from DB replay + buffer flush into pure live mode. |
| Server → Client | `demo:reset` | `{ previousMatchIds: string[], match: MatchSnapshot }` | Sent when a new demo match explicitly replaces the previous one. |
| Server → Client | `prediction:settled` | `{ matchId, innings, overNumber, settledCount, actualRuns, actualBucket, outcome }` | Match-room-isolated notification when predictions for an over are scored or voided. |
| Server → Client | `chat:message` | `ChatMessage` | Match-room-isolated broadcast of a newly persisted fan chat message. |
| Server → Client | `commentary:added` | `{ matchId, seq, commentary, source }` | Match-room-isolated AI or deterministic fallback commentary tied to a persisted delivery sequence. |
| Client → Server | `system:ping` | `{}` | Application-level keepalive probe. |
| Server → Client | `system:pong` | `{}` | Response to `system:ping`. |
| Server → Client | `system:error` | `{ code: string, message: string }` | Sent on invalid query params, missing match, malformed JSON, or unsupported event. |
