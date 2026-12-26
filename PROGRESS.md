# Krikbuzz Live — Progress Checklist

> Spec source: `Krikbuzz-Antigravity.md`  
> Note: Production infrastructure (Supabase PostgreSQL, TLS CA verification, migrations, seed, Railway continuous worker, Upstash Redis publisher) confirmed connected by user.

## Phase 1 — Foundation, Schema, TLS & Working Live Path
- [x] `.gitignore`, `.env.example`, `docker-compose.yml`, Railway `Dockerfile`
- [x] Private `krikbuzz` PostgreSQL schema (`db/migrations/0001_init_krikbuzz.sql`) + ledger + `db:migrate` / `db:check` / `db:seed`
- [x] Strict TLS verification via bundled `certs/supabase-ca.crt` + `SUPABASE_CA_CERT` override + URL SSL-param stripping + Upstash `rediss://` TLS
- [x] Fixed spurious `"Recovered unpublished ball"` log on every delivery (direct `publishCommittedBall` on hot path; `recoverUnpublishedBalls` only on startup/failure)
- [x] `GET /api/health`, `GET /api/matches`, `GET /api/matches/[id]/balls?since=seq`, `GET /api/matches/[id]/snapshot`, `GET /ws` (subscribe-buffer-replay + auto re-subscribe on Redis reconnect)

## Phase 2 — Mandatory Features (Implemented & Build-Verified)
- [x] `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me` (Argon2id via `@node-rs/argon2`, HS256 JWT via `jose`, DB-reloaded roles, `role="fan"` enforced, `scripts/bootstrap-admin.ts`)
- [x] `POST /api/matches/[id]/simulate` (admin-only `401`/`403`, shared `simulateOneBallTransaction`)
- [x] `GET/POST /api/matches/[id]/predictions` (1-based over numbering, match row-lock serialization, locks on first ball incl. wide/no-ball, partial-over policy, 10/3/0 scoring) & `GET /api/matches/[id]/leaderboard`
- [x] `GET/POST /api/matches/[id]/chat` (atomic 5/10s Redis Lua rolling rate limit + Postgres advisory-lock fallback, fail-closed LLM moderation `503`/`422`, live `type: "chat"` WS broadcast)
- [x] `POST /api/matches/[id]/ask` (LLM allowlisted intent classifier + strict Zod schema + parameterized SQL + deterministic answer rendering + `cycle`/`innings`/`coveredSeq`)
- [x] Grounded async AI commentary worker (`src/worker/ai-commentary.ts` + `validateCommentaryLine`, bounded batch=3, 6s interval, exponential retry, fallback labelling, clears `ai_jobs.payload = NULL` after persistence)
- [x] Full interactive light-palette UI (`#8EA8C3`, `#FFDAC6`, `#FA9500`, `#D4BEBE`, `#CDFFF9`) with `AuthDialog` (draft preservation + focus return), live Predict/Leaderboard/Chat/Ask/Commentary/Scorecard panels

## Phase 3 — Verification & Hardening
- [x] `npm run worker:build` (exit 0)
- [x] `npm run typecheck` (exit 0)
- [x] `npm test` (30/30 passed across 4 test files)
- [x] `npm run lint` (0 errors, 0 warnings)
- [x] `npm run build` (Next.js 15.5.31, all 14 routes built cleanly)
- [x] 50-client raw WebSocket load & reconnect replay harness (`scripts/loadtest-ws-50.ts`, `npm run loadtest:ws`)
- [ ] Live end-to-end tests against isolated test DB / deployed Vercel URL (`npm run test:contract`, `npm run test:ws`, `npm run loadtest:ws`)
- [ ] Playwright responsive screenshots (360/390/768/1440 px) & reduced-motion audit
- [ ] Optional extras: 3 grounded highlights/innings, offline PWA shell, voice Ask fallback
