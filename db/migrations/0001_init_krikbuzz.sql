-- -----------------------------------------------------------------------------
-- Krikbuzz Live — Migration 0001: Initial unexposed `krikbuzz` schema
--
-- Design goals:
--   1. Isolate all tables inside `krikbuzz` (not exposed via Supabase Data API).
--   2. Compact append-only `balls` store keyed uniquely by (match_id, seq).
--   3. `matches.current_seq` NEVER resets on restart or new demo cycle.
--   4. Leaderboard totals derived strictly from scored `predictions`.
--   5. `balls.runs` is ALWAYS total runs on the delivery INCLUDING `extras`.
-- -----------------------------------------------------------------------------

CREATE SCHEMA IF NOT EXISTS krikbuzz;

-- Revoke broad public access on the private schema.
REVOKE ALL ON SCHEMA krikbuzz FROM PUBLIC;

-- Migration ledger (rerunnable, idempotent migrations).
CREATE TABLE IF NOT EXISTS krikbuzz.schema_migrations (
  version TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Users (server-side role enforcement; signup always assigns `fan`).
CREATE TABLE IF NOT EXISTS krikbuzz.users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Matches (source of truth for monotonic `current_seq`, cycle, and row-lock scheduling).
CREATE TABLE IF NOT EXISTS krikbuzz.matches (
  id TEXT PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 64),
  title TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'T20',
  venue TEXT NOT NULL DEFAULT 'Krikbuzz Stadium',
  team_a_name TEXT NOT NULL,
  team_a_code TEXT NOT NULL CHECK (char_length(team_a_code) BETWEEN 2 AND 5),
  team_b_name TEXT NOT NULL,
  team_b_code TEXT NOT NULL CHECK (char_length(team_b_code) BETWEEN 2 AND 5),
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'paused', 'completed')),
  is_demo BOOLEAN NOT NULL DEFAULT false,
  -- Monotonic sequence high-water mark; NEVER resets on restart or new cycle.
  current_seq BIGINT NOT NULL DEFAULT 0 CHECK (current_seq >= 0),
  current_cycle INT NOT NULL DEFAULT 1 CHECK (current_cycle >= 1),
  current_innings SMALLINT NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  -- Persisted due time + lock owner prevent overlapping workers from double-generating.
  next_ball_due_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_worker_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Match cycles (allows the demo match to loop continuously while `seq` keeps increasing).
CREATE TABLE IF NOT EXISTS krikbuzz.match_cycles (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  cycle_no INT NOT NULL CHECK (cycle_no >= 1),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  target_runs INT CHECK (target_runs IS NULL OR target_runs >= 1),
  result_text TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  UNIQUE (match_id, cycle_no)
);

-- Players (rosters per match).
CREATE TABLE IF NOT EXISTS krikbuzz.players (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  team_code TEXT NOT NULL,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'allrounder' CHECK (role IN ('batter', 'bowler', 'allrounder', 'keeper')),
  batting_order SMALLINT NOT NULL CHECK (batting_order BETWEEN 1 AND 11),
  is_bowler BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (match_id, team_code, name)
);

-- Innings state (tracks live score, target, legal balls, extras, strike & bowler pointers).
CREATE TABLE IF NOT EXISTS krikbuzz.innings (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  cycle_no INT NOT NULL CHECK (cycle_no >= 1),
  innings_no SMALLINT NOT NULL CHECK (innings_no IN (1, 2)),
  batting_team_code TEXT NOT NULL,
  bowling_team_code TEXT NOT NULL,
  target_runs INT CHECK (target_runs IS NULL OR target_runs >= 1),
  runs INT NOT NULL DEFAULT 0 CHECK (runs >= 0),
  wickets SMALLINT NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls INT NOT NULL DEFAULT 0 CHECK (legal_balls >= 0),
  extras INT NOT NULL DEFAULT 0 CHECK (extras >= 0),
  striker_id BIGINT REFERENCES krikbuzz.players(id),
  non_striker_id BIGINT REFERENCES krikbuzz.players(id),
  bowler_id BIGINT REFERENCES krikbuzz.players(id),
  next_batter_order SMALLINT NOT NULL DEFAULT 3 CHECK (next_batter_order BETWEEN 1 AND 12),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, cycle_no, innings_no)
);

-- Per-player figures inside each innings (powers accurate live batting & bowling scorecards).
CREATE TABLE IF NOT EXISTS krikbuzz.player_innings_stats (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  cycle_no INT NOT NULL,
  innings_no SMALLINT NOT NULL CHECK (innings_no IN (1, 2)),
  player_id BIGINT NOT NULL REFERENCES krikbuzz.players(id) ON DELETE CASCADE,
  bat_runs INT NOT NULL DEFAULT 0 CHECK (bat_runs >= 0),
  bat_balls INT NOT NULL DEFAULT 0 CHECK (bat_balls >= 0),
  fours SMALLINT NOT NULL DEFAULT 0 CHECK (fours >= 0),
  sixes SMALLINT NOT NULL DEFAULT 0 CHECK (sixes >= 0),
  is_out BOOLEAN NOT NULL DEFAULT false,
  dismissal_text TEXT,
  bowl_legal_balls INT NOT NULL DEFAULT 0 CHECK (bowl_legal_balls >= 0),
  bowl_runs_conceded INT NOT NULL DEFAULT 0 CHECK (bowl_runs_conceded >= 0),
  bowl_wickets SMALLINT NOT NULL DEFAULT 0 CHECK (bowl_wickets >= 0),
  bowl_wides SMALLINT NOT NULL DEFAULT 0 CHECK (bowl_wides >= 0),
  bowl_noballs SMALLINT NOT NULL DEFAULT 0 CHECK (bowl_noballs >= 0),
  UNIQUE (match_id, cycle_no, innings_no, player_id)
);

-- Compact append-only delivery log.
-- Primary key (match_id, seq) enforces uniqueness and accelerates ascending range replay.
-- `runs` ALWAYS includes `extras` (e.g., wide = runs:1, extras:1, is_legal:false).
CREATE TABLE IF NOT EXISTS krikbuzz.balls (
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL CHECK (seq > 0),
  cycle_no INT NOT NULL CHECK (cycle_no >= 1),
  innings_no SMALLINT NOT NULL CHECK (innings_no IN (1, 2)),
  over_no SMALLINT NOT NULL CHECK (over_no >= 0),
  ball_no SMALLINT NOT NULL CHECK (ball_no >= 0),
  batter_name TEXT NOT NULL,
  bowler_name TEXT NOT NULL,
  runs SMALLINT NOT NULL CHECK (runs >= 0),
  extras SMALLINT NOT NULL DEFAULT 0 CHECK (extras >= 0),
  extra_type TEXT CHECK (extra_type IS NULL OR extra_type IN ('wide', 'noball', 'bye', 'legbye')),
  is_legal BOOLEAN NOT NULL,
  is_wicket BOOLEAN NOT NULL DEFAULT false,
  wicket_type TEXT,
  score_runs INT NOT NULL CHECK (score_runs >= 0),
  score_wickets SMALLINT NOT NULL CHECK (score_wickets BETWEEN 0 AND 10),
  score_legal_balls INT NOT NULL CHECK (score_legal_balls >= 0),
  score_target INT CHECK (score_target IS NULL OR score_target >= 1),
  commentary TEXT,
  commentary_status TEXT NOT NULL DEFAULT 'pending' CHECK (commentary_status IN ('pending', 'ai', 'fallback')),
  -- Tracks durable publish recovery if Redis hiccups right after DB commit.
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX IF NOT EXISTS ix_balls_unpublished
  ON krikbuzz.balls (match_id, seq)
  WHERE published_at IS NULL;

CREATE INDEX IF NOT EXISTS ix_balls_cycle_innings_over
  ON krikbuzz.balls (match_id, cycle_no, innings_no, over_no);

-- Predictions (serialized with match row lock; unique per user/match/cycle/innings/over).
CREATE TABLE IF NOT EXISTS krikbuzz.predictions (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES krikbuzz.users(id) ON DELETE CASCADE,
  cycle_no INT NOT NULL CHECK (cycle_no >= 1),
  innings_no SMALLINT NOT NULL CHECK (innings_no IN (1, 2)),
  over_no SMALLINT NOT NULL CHECK (over_no >= 0),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  actual_runs INT CHECK (actual_runs IS NULL OR actual_runs >= 0),
  points INT CHECK (points IS NULL OR points IN (0, 3, 10)),
  scored_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, cycle_no, innings_no, over_no)
);

CREATE INDEX IF NOT EXISTS ix_predictions_settle
  ON krikbuzz.predictions (match_id, cycle_no, innings_no, over_no)
  WHERE scored_at IS NULL;

-- Deterministic leaderboard derived strictly from scored predictions.
CREATE OR REPLACE VIEW krikbuzz.leaderboard AS
SELECT
  p.match_id,
  p.user_id,
  u.name AS user_name,
  COALESCE(SUM(p.points), 0)::INT AS total_points,
  COUNT(*) FILTER (WHERE p.points = 10)::INT AS exact_hits,
  COUNT(*) FILTER (WHERE p.scored_at IS NOT NULL)::INT AS settled_count,
  RANK() OVER (
    PARTITION BY p.match_id
    ORDER BY COALESCE(SUM(p.points), 0) DESC,
             COUNT(*) FILTER (WHERE p.points = 10) DESC,
             u.name ASC,
             p.user_id ASC
  )::INT AS rank
FROM krikbuzz.predictions p
JOIN krikbuzz.users u ON u.id = p.user_id
WHERE p.scored_at IS NOT NULL
GROUP BY p.match_id, p.user_id, u.name;

-- Fan chat messages (moderated before insert).
CREATE TABLE IF NOT EXISTS krikbuzz.chat_messages (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES krikbuzz.users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_chat_match_created
  ON krikbuzz.chat_messages (match_id, created_at DESC);

-- Durable async AI jobs (commentary generation off the live scoring path).
-- `payload` is cleared to NULL once persisted to `balls.commentary`.
CREATE TABLE IF NOT EXISTS krikbuzz.ai_jobs (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL CHECK (seq > 0),
  job_type TEXT NOT NULL DEFAULT 'commentary' CHECK (job_type IN ('commentary', 'highlights')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload JSONB,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (match_id, seq, job_type)
);

CREATE INDEX IF NOT EXISTS ix_ai_jobs_pending
  ON krikbuzz.ai_jobs (next_run_at, id)
  WHERE status IN ('pending', 'failed');

-- Match summaries (e.g. grounded highlights per innings).
CREATE TABLE IF NOT EXISTS krikbuzz.match_summaries (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES krikbuzz.matches(id) ON DELETE CASCADE,
  cycle_no INT NOT NULL CHECK (cycle_no >= 1),
  innings_no SMALLINT NOT NULL CHECK (innings_no IN (1, 2)),
  kind TEXT NOT NULL DEFAULT 'highlights' CHECK (kind IN ('highlights', 'recap')),
  covered_seq BIGINT NOT NULL CHECK (covered_seq >= 0),
  content JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, cycle_no, innings_no, kind)
);

-- Optional least-privilege runtime role grants (applied safely only if role exists).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'krikbuzz_app') THEN
    GRANT USAGE ON SCHEMA krikbuzz TO krikbuzz_app;
    GRANT SELECT, INSERT, UPDATE ON
      krikbuzz.users,
      krikbuzz.matches,
      krikbuzz.match_cycles,
      krikbuzz.players,
      krikbuzz.innings,
      krikbuzz.player_innings_stats,
      krikbuzz.balls,
      krikbuzz.predictions,
      krikbuzz.chat_messages,
      krikbuzz.ai_jobs,
      krikbuzz.match_summaries
    TO krikbuzz_app;
    GRANT SELECT ON krikbuzz.leaderboard, krikbuzz.schema_migrations TO krikbuzz_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA krikbuzz TO krikbuzz_app;
  END IF;
END $$;
