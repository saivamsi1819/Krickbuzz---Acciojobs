-- Krikbuzz Live — Stage 1 Initial Schema
-- Safe to run once via transactional migration runner (server/db/migrate.ts).
-- Contains no destructive statements and no credentials.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_users_email_normalized CHECK (email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 254),
  CONSTRAINT chk_users_name_nonempty CHECK (char_length(btrim(name)) BETWEEN 1 AND 100)
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('pending', 'live', 'innings_break', 'completed')),
  team_home TEXT NOT NULL,
  team_away TEXT NOT NULL,
  format_overs INTEGER NOT NULL DEFAULT 20 CHECK (format_overs > 0),
  current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0 CHECK (runs >= 0),
  wickets INTEGER NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls INTEGER NOT NULL DEFAULT 0 CHECK (legal_balls >= 0),
  target_runs INTEGER NULL CHECK (target_runs IS NULL OR target_runs >= 1),
  last_seq BIGINT NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  result_summary TEXT NULL,
  state_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_matches_status ON matches (status);

CREATE TABLE IF NOT EXISTS deliveries (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL CHECK (seq >= 1),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 0),
  ball_in_over INTEGER NOT NULL CHECK (ball_in_over >= 1),
  is_legal BOOLEAN NOT NULL,
  batter_name TEXT NOT NULL,
  bowler_name TEXT NOT NULL,
  batter_runs INTEGER NOT NULL DEFAULT 0 CHECK (batter_runs >= 0),
  extra_type TEXT NULL CHECK (extra_type IN ('wide', 'no_ball', 'bye', 'leg_bye')),
  extra_runs INTEGER NOT NULL DEFAULT 0 CHECK (extra_runs >= 0),
  total_runs INTEGER NOT NULL CHECK (total_runs = batter_runs + extra_runs),
  is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type TEXT NULL CHECK (
    wicket_type IS NULL OR
    wicket_type IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')
  ),
  short_summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_deliveries_match_seq UNIQUE (match_id, seq),
  CONSTRAINT chk_deliveries_wicket_consistency CHECK (
    (is_wicket = FALSE AND wicket_type IS NULL) OR
    (is_wicket = TRUE AND wicket_type IS NOT NULL)
  ),
  CONSTRAINT chk_deliveries_extra_consistency CHECK (
    (extra_type IS NULL AND extra_runs = 0) OR
    (extra_type IS NOT NULL AND extra_runs >= 1)
  )
);

CREATE INDEX IF NOT EXISTS idx_deliveries_match_seq_asc ON deliveries (match_id, seq ASC);
CREATE INDEX IF NOT EXISTS idx_deliveries_match_seq_desc ON deliveries (match_id, seq DESC);

-- Enable Row Level Security with deny-by-default (no permissive anon/public policies).
-- All application reads/writes go exclusively through the trusted Express backend.
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE deliveries ENABLE ROW LEVEL SECURITY;

-- Seed the persistent demo match if it does not already exist.
-- ON CONFLICT DO NOTHING ensures reruns never reset live score or sequence.
INSERT INTO matches (
  id,
  title,
  status,
  team_home,
  team_away,
  format_overs,
  current_innings,
  batting_team,
  bowling_team,
  runs,
  wickets,
  legal_balls,
  target_runs,
  last_seq,
  result_summary,
  state_json
)
VALUES (
  'demo',
  'Royal Strikers vs Coastal Titans',
  'live',
  'Royal Strikers',
  'Coastal Titans',
  20,
  1,
  'Royal Strikers',
  'Coastal Titans',
  0,
  0,
  0,
  NULL,
  0,
  NULL,
  '{
    "homeLineup": ["A. Sharma", "R. Verma", "K. Patel", "V. Rao", "S. Iyer", "M. Ali", "D. Nair", "T. Singh", "P. Kumar", "N. Joshi", "J. Khan"],
    "awayLineup": ["L. Brooks", "H. Reed", "C. Silva", "E. Hayes", "M. Patel", "B. Cole", "A. Das", "R. Sen", "K. Malik", "D. Roy", "O. Price"],
    "strikerIndex": 0,
    "nonStrikerIndex": 1,
    "nextBatterIndex": 2,
    "bowlerIndex": 6,
    "innings1Summary": null
  }'::jsonb
)
ON CONFLICT (id) DO NOTHING;
