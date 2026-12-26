# Krikbuzz Live — Architecture & TLS Reference

## Active Architecture

```text
Browser / Mobile Client
  │  HTTPS REST (/api/*) + Native WebSocket (/ws?matchId=demo&since=<seq>)
  ▼
Next.js 15 App Router (Vercel Fluid Compute — Node.js runtime)
  ├─ Runtime PG Pool (DATABASE_URL, Supabase Transaction Pooler :6543)
  │    └─ TLS verified via Supabase Root 2021 CA (rejectUnauthorized: true)
  └─ Redis Subscriber Hub (REDIS_URL, Upstash rediss:// TLS :6379)
       ▲
       │ Pub/Sub (committed events only)
       │
Always-On TypeScript Worker (Railway Docker — single instance, Serverless off)
  ├─ Session PG Pool (SESSION_DATABASE_URL, Supabase Session Pooler :5432)
  │    └─ TLS verified via Supabase Root 2021 CA (rejectUnauthorized: true)
  ├─ Redis Publisher (REDIS_URL, Upstash rediss:// TLS :6379)
  └─ Exponential retry backoff (1s → 30s) + safe credential-redacted diagnostics
```

---

## SSL / TLS Verification Strategy (Supabase PostgreSQL & Upstash Redis)

1. **Why `self-signed certificate in certificate chain` occurred:**
   Supabase pooler endpoints (`*.pooler.supabase.com`) serve a certificate signed by `Supabase Root 2021 CA`, which is **not** in Node.js's default system trust store (`node:22-alpine` on Railway / Vercel). Passing `{ rejectUnauthorized: true }` without `ca` caused Node.js TLS validation to fail with `SELF_SIGNED_CERT_IN_CHAIN` during PostgreSQL startup (`getUnpublishedBalls` and `simulateOneBallTransaction`).
2. **Never disable TLS verification:**
   `NODE_TLS_REJECT_UNAUTHORIZED=0` and `rejectUnauthorized: false` are intentionally forbidden. Remote PostgreSQL and `rediss://` Redis connections **always** verify certificates and hostnames (`servername`).
3. **CA resolution priority (`src/lib/db.ts`):**
   1. `SUPABASE_CA_CERT` server-side env var (raw multiline PEM or single-line `\n`-escaped PEM, validated with `crypto.X509Certificate`).
   2. `SUPABASE_CA_CERT_PATH` optional explicit file path.
   3. Bundled public root cert `certs/supabase-ca.crt` (included in Docker via `COPY certs/supabase-ca.crt ./certs/supabase-ca.crt` and in Vercel via `outputFileTracingIncludes` in `next.config.ts`).
4. **URL `sslmode` override protection:**
   `pg-connection-string` overwrites an explicit `ssl` object when query parameters such as `?sslmode=require` exist in `connectionString`. `sanitizePostgresUrl()` strips `sslmode`, `sslrootcert`, `sslcert`, `sslkey`, `ssl`, and `uselibpqcompat` before creating `new Pool(...)`, guaranteeing our explicit `{ rejectUnauthorized: true, servername, ca }` configuration always wins.
5. **Upstash Redis (`src/lib/redis.ts`):**
   Uses `rediss://` with explicit `tls: { rejectUnauthorized: true, servername: parsed.hostname }`. Connection lifecycle listeners (`ready`, `error`, `reconnecting`) log only host, port, TLS state, and redacted error messages—never credentials or tokens.
6. **Pooler separation:**
   - **Vercel serverless APIs & `/ws` (`getRuntimePool()`):** `DATABASE_URL` → Supabase **transaction pooler (port `6543`)**, unnamed parameterized queries (prepared statements disabled).
   - **Migrations, seeds, and Railway worker (`createSessionPool()`):** `SESSION_DATABASE_URL` → Supabase **session pooler / direct (port `5432`)**, supports DDL and row-level locking (`FOR UPDATE`).
7. **Local Windows development:**
   - Connecting to `localhost` / `127.0.0.1` (`docker compose up -d`) disables TLS automatically for local-only containers.
   - Connecting from Windows to Supabase works identically via `certs/supabase-ca.crt` or `SUPABASE_CA_CERT` in `.env.local`.

---

## Database Schema (`krikbuzz` private schema)

Created via versioned idempotent SQL in [0001_init_krikbuzz.sql](db/migrations/0001_init_krikbuzz.sql):
- `krikbuzz.schema_migrations` — migration ledger with SHA-256 checksums
- `krikbuzz.users` — accounts with server-enforced roles (`fan` / `admin`)
- `krikbuzz.matches` — match state, monotonic `current_seq`, `next_ball_due_at`
- `krikbuzz.match_cycles`, `krikbuzz.innings`, `krikbuzz.players`, `krikbuzz.player_innings_stats`
- `krikbuzz.balls` — compact append-only delivery log, PK `(match_id, seq)`, `runs` includes `extras`
- `krikbuzz.predictions` & `krikbuzz.leaderboard` view — deterministic rankings from scored predictions
- `krikbuzz.chat_messages`, `krikbuzz.ai_jobs`, `krikbuzz.match_summaries`
