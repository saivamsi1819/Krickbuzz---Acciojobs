# Database Plan — Krikbuzz Live

Target engine: **Supabase Free PostgreSQL** (500 MB database limit, backend-only access via `pg.Pool`).

---

## Migrations Applied (Stage 1)

- Runner: `server/db/migrate.ts` (`npm run db:migrate`). Uses `pg_advisory_lock` and wraps each SQL file + tracking insert in `BEGIN ... COMMIT`.
- `001_initial_schema.sql`: Applied idempotently to Supabase PostgreSQL (second run skipped cleanly). Contains zero destructive statements and zero credentials.

---

## Actual Schema (Stage 1)

*(Note: A `sessions` table was intentionally omitted because Stage 1 uses stateless signed HS256 JWT tokens verified with `JWT_SECRET`.)*

### 1. `schema_migrations`
- `version TEXT PRIMARY KEY`
- `applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 2. `users`
- `id UUID PRIMARY KEY`
- `email TEXT NOT NULL UNIQUE` (`CHECK (email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 254)`)
- `name TEXT NOT NULL` (`CHECK (char_length(btrim(name)) BETWEEN 1 AND 100)`)
- `password_hash TEXT NOT NULL` (bcrypt hash)
- `role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin'))`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`

### 3. `matches`
- `id TEXT PRIMARY KEY` (seeded with `'demo'` via `ON CONFLICT DO NOTHING`)
- `title TEXT NOT NULL`
- `status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('pending', 'live', 'innings_break', 'completed'))`
- `team_home TEXT NOT NULL`, `team_away TEXT NOT NULL`
- `format_overs INTEGER NOT NULL DEFAULT 20 CHECK (format_overs > 0)`
- `current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2))`
- `batting_team TEXT NOT NULL`, `bowling_team TEXT NOT NULL`
- `runs INTEGER NOT NULL DEFAULT 0 CHECK (runs >= 0)`
- `wickets INTEGER NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10)`
- `legal_balls INTEGER NOT NULL DEFAULT 0 CHECK (legal_balls >= 0)`
- `target_runs INTEGER NULL CHECK (target_runs IS NULL OR target_runs >= 1)`
- `last_seq BIGINT NOT NULL DEFAULT 0 CHECK (last_seq >= 0)`
- `result_summary TEXT NULL`
- `state_json JSONB NOT NULL DEFAULT '{}'::jsonb` (lineups, striker/non-striker/bowler indices, innings 1 summary)
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index:** `idx_matches_status ON matches (status)`

### 4. `deliveries`
- `id BIGSERIAL PRIMARY KEY`
- `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
- `seq BIGINT NOT NULL CHECK (seq >= 1)`
- `innings INTEGER NOT NULL CHECK (innings IN (1, 2))`
- `over_number INTEGER NOT NULL CHECK (over_number >= 0)`
- `ball_in_over INTEGER NOT NULL CHECK (ball_in_over >= 1)`
- `is_legal BOOLEAN NOT NULL`
- `batter_name TEXT NOT NULL`, `bowler_name TEXT NOT NULL`
- `batter_runs INTEGER NOT NULL DEFAULT 0 CHECK (batter_runs >= 0)`
- `extra_type TEXT NULL CHECK (extra_type IN ('wide', 'no_ball', 'bye', 'leg_bye'))`
- `extra_runs INTEGER NOT NULL DEFAULT 0 CHECK (extra_runs >= 0)`
- `total_runs INTEGER NOT NULL CHECK (total_runs = batter_runs + extra_runs)`
- `is_wicket BOOLEAN NOT NULL DEFAULT FALSE`
- `wicket_type TEXT NULL` (`bowled | caught | lbw | run_out | stumped | hit_wicket`, paired consistently with `is_wicket`)
- `short_summary TEXT NOT NULL`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Constraints:** `uq_deliveries_match_seq UNIQUE (match_id, seq)`, extra consistency check, wicket consistency check.
- **Indexes:** `idx_deliveries_match_seq_asc (match_id, seq ASC)`, `idx_deliveries_match_seq_desc (match_id, seq DESC)`.

---

## Row Level Security & Actual Database Role Behavior

- **RLS is enabled** (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) on all 4 tables: `schema_migrations`, `users`, `matches`, `deliveries`.
- **0 permissive policies** exist — PostgREST `anon` and `authenticated` roles are denied all access by default.
- **Verified Supabase backend role:** `current_user = postgres`, `rolsuper = false`, **`rolbypassrls = true`**.
  - Because `postgres` holds `BYPASSRLS`, RLS does **not** restrict the backend Express service itself. Application-level JWT verification, role checks, parameterized queries, and server-side validation are therefore strictly enforced in Express middleware and services.

## TLS Verification Configuration

- `server/db/pool.ts` defaults strictly to `rejectUnauthorized: true` with default hostname verification for remote PostgreSQL connections.
- `DATABASE_SSL_CA` contains the `Supabase Root 2021 CA` PEM certificate; `server/config/env.ts` normalizes single-line space-flattened Secrets input while preserving full chain validation. Live connections are verified over TLSv1.3.

---

## Migrations & Tables Added (Stage 3)

- `002_stage3_predictions_chat.sql`: Applied idempotently to Supabase PostgreSQL (second run skipped cleanly). Strictly additive, zero destructive statements.

### 5. `predictions`
- `id BIGSERIAL PRIMARY KEY`
- `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
- `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `innings INTEGER NOT NULL CHECK (innings IN (1, 2))`
- `over_number INTEGER NOT NULL CHECK (over_number >= 1)` (**1-based** cricket over; maps to `deliveries.over_number = over_number - 1`)
- `bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+'))`
- `status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'won', 'lost', 'void'))`
- `actual_runs INTEGER NULL`, `actual_bucket TEXT NULL`, `points_awarded INTEGER NOT NULL DEFAULT 0 CHECK (points_awarded IN (0, 10))`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `settled_at TIMESTAMPTZ NULL`
- **Constraints:** `uq_predictions_user_match_innings_over UNIQUE (user_id, match_id, innings, over_number)`, `chk_predictions_settlement_consistency`
- **Indexes:** `idx_predictions_match_innings_over_status`, `idx_predictions_match_user`, `idx_predictions_match_status_user`
- **RLS:** Enabled (`0` public policies).

### 6. `chat_messages`
- `id BIGSERIAL PRIMARY KEY`
- `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
- `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
- `user_name TEXT NOT NULL CHECK (char_length(btrim(user_name)) BETWEEN 1 AND 100)`
- `body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 300)`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Index:** `idx_chat_messages_match_id_desc (match_id, id DESC)`
- **RLS:** Enabled (`0` public policies).

---

## Migrations & Tables Added (Stage 4)

- `003_stage4_ai_commentary.sql`: Applied idempotently to Supabase PostgreSQL (run 1 applied `1`, run 2 skipped `3`). Strictly additive, zero destructive statements.

### 7. `delivery_commentary`
- `id BIGSERIAL PRIMARY KEY`
- `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE`
- `seq BIGINT NOT NULL CHECK (seq >= 1)`
- `commentary TEXT NOT NULL CHECK (char_length(btrim(commentary)) BETWEEN 1 AND 500)`
- `source TEXT NOT NULL CHECK (source IN ('gemini', 'fallback'))`
- `model TEXT NULL`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Constraints:** `uq_delivery_commentary_match_seq UNIQUE (match_id, seq)`, composite FK `(match_id, seq) REFERENCES deliveries(match_id, seq) ON DELETE CASCADE`.
- **Index:** `idx_delivery_commentary_match_seq_asc (match_id, seq ASC)`
- **RLS:** Enabled (`0` public policies).

All 7 earlier tables (`schema_migrations`, `users`, `matches`, `deliveries`, `predictions`, `chat_messages`, `delivery_commentary`) have `rowsecurity = true` and `0` permissive public policies.

---

## Migrations & Tables Added (AI Optimization — Pending Live Execution)

- `004_ai_budget_and_usage.sql`: Strictly additive, zero destructive statements, RLS enabled (`0` public policies). **Not yet applied to live Supabase DB from the AI Studio shell** (because `DATABASE_URL` is absent from standalone shell env); run `npm run db:migrate` in a DB-configured environment.

### 8. `ai_request_log`
- `id BIGSERIAL PRIMARY KEY`
- `usage_date DATE NOT NULL`
- `match_id TEXT NULL`
- `feature TEXT NOT NULL CHECK (feature IN ('commentary', 'qa'))`
- `event_key TEXT NULL` (partial unique index `uq_ai_request_log_event_key WHERE event_key IS NOT NULL` prevents duplicate commentary upgrades across instances)
- `event_type TEXT NULL`
- `model TEXT NOT NULL`
- `status TEXT NOT NULL CHECK (status IN ('reserved', 'succeeded', 'failed', 'timeout', 'quota_error'))`
- `input_tokens`, `output_tokens`, `thought_tokens`, `latency_ms` (`INTEGER NULL`)
- `error_code TEXT NULL`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `completed_at TIMESTAMPTZ NULL`
- **Concurrency:** Reservations serialize via `pg_advisory_xact_lock(hashtext('krikbuzz:ai_budget:' || usage_date))`.
- **RLS:** Enabled (`0` public policies).

### 9. `ai_fallback_daily`
- Composite PK `(usage_date, feature, match_id, reason)`
- `count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0)`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- Tracks deterministic fallbacks, routine skips, rate-interval skips, and cache hits **separately** from Gemini API calls.
- **RLS:** Enabled (`0` public policies).

### Migration `005_ai_fallback_router_metrics.sql` (Pending Live Execution)
- Strictly additive `ALTER TABLE ai_request_log`:
  - `is_fallback BOOLEAN NOT NULL DEFAULT FALSE`
  - `attempt_number SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_number >= 0)`
- Adds `idx_ai_request_log_date_model (usage_date, model, status)` and `idx_ai_request_log_date_fallback (usage_date, is_fallback, status)`.
- Run `npm run db:migrate` in a DB-configured environment alongside `004_ai_budget_and_usage.sql`.

## Sequence Strategy, Single Demo Match Lifecycle & Restart Recovery

- No schema changes were required for Stage 2 or the Redis/single-demo update.
- `matches.last_seq` is the authoritative monotonically increasing delivery sequence per match.
- Every delivery executes inside a single PostgreSQL transaction: `SELECT ... FOR UPDATE` → compute next delivery → `INSERT INTO deliveries` → `UPDATE matches` → `COMMIT`.
- **Single current demo match policy:** All historical demo matches (`demo`, `demo-2`, `demo-3`) and their 706 deliveries were deleted transactionally (0 orphans; unrelated `users` untouched). At most one current demo match exists at a time.
- On restart, `resolveActiveMatch()` reuses the existing demo match as-is (even if completed). Only when zero demo matches exist does it create one fresh match (`<base>-<timestamp>-<hex>`) at `seq = 0`.
- When explicitly replaced (`replaceDemoMatch()`), previous demo match(es) and their deliveries are deleted inside a transaction before creating the fresh match. Unrelated matches and users are never matched by `isDemoMatchId()`.
- On restart, `DemoMatchSimulator.restore()` reads `matches.last_seq` and resumes on the 3-second cadence without backfilling missed downtime ticks.
