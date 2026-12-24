# API Contract — Krikbuzz Live

All endpoints share one public origin. REST lives under `/api/*`; WebSockets live at `/ws`.

Status legend:
- **Implemented (Stage 0)** — active now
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
- Authentication (Stage 3+): protected routes require `Authorization: Bearer <token>` (or documented session transport finalized in Stage 3). Unauthenticated calls return `401`.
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

### Match & Ball-by-Ball (Planned — Stage 2)

#### `GET /api/match/demo`
- **Auth:** Public
- **Response `200 OK`:** Current match snapshot (`MatchSnapshot` in `shared/contracts.ts`): teams, status, innings, runs, wickets, overs, legal balls, run rate, striker/non-striker, bowler, latest sequence number, recent commentary summary.

#### `GET /api/match/demo/balls?beforeSeq=<n>&limit=<1..50>`
- **Auth:** Public
- **Response `200 OK`:** `{ items: DeliveryRecord[], nextBeforeSeq: number | null, latestSequence: number }`.

---

### Authentication (Planned — Stage 3)

#### `POST /api/auth/register`
- **Body:** `{ username, email, password }`
- **Response `201 Created`:** `{ user: PublicUser, token: string }`

#### `POST /api/auth/login`
- **Body:** `{ email, password }`
- **Response `200 OK`:** `{ user: PublicUser, token: string }`

#### `POST /api/auth/logout`
- **Auth:** Required
- **Response `204 No Content`**

#### `GET /api/auth/me`
- **Auth:** Required
- **Response `200 OK`:** `{ user: PublicUser }`

---

### Predictions & Leaderboard (Planned — Stage 4)

#### `GET /api/predictions/me?matchId=demo`
- **Auth:** Required
- **Response `200 OK`:** User's submitted and settled predictions for the match.

#### `POST /api/predictions`
- **Auth:** Required
- **Body:** `{ matchId: "demo", targetSequence: number, pick: PredictionPick }`
- **Validation:** Target delivery must not have been persisted yet; one prediction per user per target.
- **Response `201 Created`:** `{ prediction: PredictionRecord }`

#### `GET /api/leaderboard?limit=<1..100>&offset=<0..>`
- **Auth:** Public
- **Response `200 OK`:** `{ items: LeaderboardEntry[], total: number }`

---

### Fan Chat (Planned — Stage 4)

#### `GET /api/chat/messages?matchId=demo&beforeId=<n>&limit=<1..100>`
- **Auth:** Public
- **Response `200 OK`:** `{ items: ChatMessage[], nextBeforeId: number | null }`

#### `POST /api/chat/messages`
- **Auth:** Required
- **Body:** `{ matchId: "demo", body: string }` (trimmed, max length enforced server-side, plain text only)
- **Response `201 Created`:** `{ message: ChatMessage }`

---

### AI Commentary & Grounded Q&A (Planned — Stage 5)

#### `POST /api/match/demo/qa`
- **Auth:** Public or authenticated (rate-limited; finalized in Stage 5)
- **Body:** `{ question: string }`
- **Response `200 OK`:**
  ```json
  {
    "answer": "Grounded answer based solely on persisted match state",
    "source": "gemini | fallback",
    "groundedSequence": 42
  }
  ```

---

## WebSocket Contract (`/ws`)

Every message uses the envelope defined in `shared/contracts.ts`:

```json
{
  "type": "event:name",
  "payload": {},
  "timestamp": "2026-12-23T00:00:00.000Z"
}
```

### Implemented Events (Stage 0)

| Direction | Event `type` | Payload | Description |
| --- | --- | --- | --- |
| Server → Client | `system:connected` | `{ matchId: "demo", stage: 0, message: string }` | Sent immediately on socket open. |
| Client → Server | `system:ping` | `{}` | Application-level keepalive probe. |
| Server → Client | `system:pong` | `{}` | Response to `system:ping`. |
| Server → Client | `system:error` | `{ code: string, message: string }` | Sent when a client message is malformed or unknown. |

### Planned Events (Stages 2–5)

| Direction | Event `type` | Stage | Description |
| --- | --- | --- | --- |
| Server → Client | `match:snapshot` | 2 | Full authoritative match state on subscribe/resync. |
| Server → Client | `ball:recorded` | 2 | Broadcast strictly after DB commit of a delivery. |
| Server → Client | `prediction:settled` | 4 | Notification when predictions for a sequence settle. |
| Server → Client | `chat:message` | 4 | Broadcast of a newly persisted fan chat message. |
| Server → Client | `commentary:added` | 5 | AI or deterministic fallback commentary tied to a sequence. |
