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
