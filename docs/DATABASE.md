# Database Plan — Krikbuzz Live

Target engine: **Supabase Free PostgreSQL** (500 MB database limit, backend-only access via `pg.Pool`).

> Stage 0 creates the pool module and migration directory only. SQL migrations will be authored and executed in **Stage 1**. Do not invent tables in code without updating this document.

---

## Core Design Rules

- All tables use explicit primary keys, `NOT NULL` constraints, and `CHECK` constraints where domain values are bounded.
- All timestamps use `TIMESTAMPTZ` in UTC (`DEFAULT NOW()`).
- All queries use parameterized placeholders (`$1, $2, ...`).
- Every simulated delivery for match `"demo"` is uniquely keyed by `(match_id, sequence)` so duplicates are impossible and recovery is deterministic.
- Never store plaintext passwords — store salted `scrypt` hashes (`salt:hash`).

---

## Planned Schema (Stage 1–4)

### 1. `schema_migrations` (Stage 1)
Tracks applied idempotent SQL migrations.
- `version TEXT PRIMARY KEY`
- `applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 2. `matches` (Stage 1)
Authoritative snapshot for each match (seeded with `id = 'demo'`).
- `id TEXT PRIMARY KEY` (`'demo'`)
- `title TEXT NOT NULL`
- `status TEXT NOT NULL CHECK (status IN ('pending', 'live', 'innings_break', 'completed'))`
- `team_home TEXT NOT NULL`
- `team_away TEXT NOT NULL`
- `format_overs INTEGER NOT NULL DEFAULT 20`
- `current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2))`
- `batting_team TEXT NOT NULL`
- `bowling_team TEXT NOT NULL`
- `runs INTEGER NOT NULL DEFAULT 0`
- `wickets INTEGER NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10)`
- `legal_balls INTEGER NOT NULL DEFAULT 0`
- `target_runs INTEGER NULL`
- `last_sequence BIGINT NOT NULL DEFAULT 0`
- `result_summary TEXT NULL`
- `state_json JSONB NOT NULL DEFAULT '{}'::jsonb` (lineup, striker/non-striker, bowler figures, innings 1 summary)
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 3. `deliveries` (Stage 1)
Immutable append-only ball-by-ball ledger.
- `id BIGSERIAL PRIMARY KEY`
- `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
- `sequence BIGINT NOT NULL`
- `innings INTEGER NOT NULL CHECK (innings IN (1, 2))`
- `over_number INTEGER NOT NULL CHECK (over_number >= 0)`
- `ball_in_over INTEGER NOT NULL CHECK (ball_in_over >= 1)`
- `is_legal BOOLEAN NOT NULL`
- `runs_off_bat INTEGER NOT NULL DEFAULT 0`
- `extra_type TEXT NULL CHECK (extra_type IN ('wide', 'no_ball', 'bye', 'leg_bye'))`
- `extra_runs INTEGER NOT NULL DEFAULT 0`
- `total_runs INTEGER NOT NULL`
- `is_wicket BOOLEAN NOT NULL DEFAULT FALSE`
- `wicket_type TEXT NULL`
- `striker_name TEXT NOT NULL`
- `bowler_name TEXT NOT NULL`
- `short_summary TEXT NOT NULL`
- `commentary TEXT NULL`
- `commentary_source TEXT NULL CHECK (commentary_source IN ('gemini', 'fallback'))`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Constraint:** `UNIQUE (match_id, sequence)`
- **Index:** `idx_deliveries_match_seq_desc ON deliveries (match_id, sequence DESC)`

### 4. `users` (Stage 3)
Registered accounts.
- `id UUID PRIMARY KEY`
- `username TEXT NOT NULL UNIQUE`
- `email TEXT NOT NULL UNIQUE`
- `password_hash TEXT NOT NULL`
- `role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'))`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 5. `sessions` (Stage 3)
Server-side opaque session tokens (hashed with SHA-256 at rest).
- `id UUID PRIMARY KEY`
- `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `token_hash TEXT NOT NULL UNIQUE`
- `expires_at TIMESTAMPTZ NOT NULL`
- `revoked_at TIMESTAMPTZ NULL`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index:** `idx_sessions_user_id ON sessions (user_id)`
- **Index:** `idx_sessions_expires_at ON sessions (expires_at)`

### 6. `predictions` (Stage 4)
User predictions targeting an upcoming delivery sequence.
- `id BIGSERIAL PRIMARY KEY`
- `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
- `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `target_sequence BIGINT NOT NULL`
- `pick TEXT NOT NULL CHECK (pick IN ('dot', 'single_or_double', 'boundary', 'wicket', 'extra'))`
- `status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'won', 'lost', 'void'))`
- `points_awarded INTEGER NOT NULL DEFAULT 0`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `settled_at TIMESTAMPTZ NULL`
- **Constraint:** `UNIQUE (match_id, user_id, target_sequence)`
- **Index:** `idx_predictions_pending ON predictions (match_id, target_sequence) WHERE status = 'pending'`
- **Index:** `idx_predictions_user ON predictions (user_id, created_at DESC)`

### 7. `chat_messages` (Stage 4)
Persisted fan chat.
- `id BIGSERIAL PRIMARY KEY`
- `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
- `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500)`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index:** `idx_chat_match_id_desc ON chat_messages (match_id, id DESC)`

---

## Sequence Strategy & Restart Recovery

- `matches.last_sequence` is the authoritative monotonically increasing delivery sequence for `"demo"`.
- Each delivery runs inside a single PostgreSQL transaction:
  1. Lock match row (`SELECT ... FROM matches WHERE id = $1 FOR UPDATE`).
  2. Compute `nextSequence = last_sequence + 1`.
  3. Insert into `deliveries` with `(match_id, nextSequence)`.
  4. Update `matches` snapshot and `last_sequence = nextSequence`.
  5. `COMMIT`.
- Only after `COMMIT` succeeds does the WebSocket hub broadcast `ball:recorded`.
- On restart or cold start, the server reads `matches` for `"demo"` and schedules the next single tick 3 seconds later. **It never catches up or backfills overdue ticks from downtime.**

---

## Storage Retention Strategy (Supabase Free 500 MB)

- Retain full match state indefinitely on `matches`.
- When demo matches cycle across days/weeks, prune old `deliveries` beyond the most recent 10,000 rows (approx. 4–6 MB), keeping current match sequence numbers intact.
- Prune `chat_messages` beyond the most recent 5,000 rows per match.
- Delete expired or revoked `sessions` rows older than 7 days.
- Run lightweight pruning on startup and once every 6 hours (Stage 6).
- With these caps, database size stays comfortably under 50 MB (<10% of the Supabase Free quota).
