# Krikbuzz Live

A real-time cricket match centre built with **Next.js 15 App Router**, **strict TypeScript**, **Tailwind CSS v4**, **native WebSockets** (`@vercel/functions@3.13.0` `upgradeWebSocket` + `ws`), **Supabase PostgreSQL** (`krikbuzz` private schema), **TLS Redis pub/sub**, and an independent always-on **TypeScript worker**.

> **Status:** **Phase 1 implemented and build-verified locally.**  
> Track live progress in [PROGRESS.md](PROGRESS.md). An earlier FastAPI draft exists in `backend/` and is preserved untouched.

---

## Verified Local Checks (Phase 1)

| Check | Command | Result |
| --- | --- | --- |
| Worker TypeScript compile | `npm run worker:build` | **Passed** |
| TypeScript strict check | `npm run typecheck` | **Passed** |
| Unit & route tests | `npm test` | **Passed (15/15)** |
| ESLint | `npm run lint` | **Passed (0 errors, 0 warnings)** |
| Next.js production build | `npm run build` | **Passed (`/` + `/api/*` + `/ws`)** |
| Live DB migration / seed / worker | `npm run db:migrate`, `db:seed`, `worker` | **Untested (requires `.env.local` Postgres)** |
| Live WebSocket (`vercel dev`) | `npm run dev:ws` + `npm run test:ws` | **Untested (requires DB + Vercel CLI `>=54.14.2`)** |

---

## Environment Variables (`.env.local`)

Copy `.env.example` to `.env.local` and fill in your credentials (never commit `.env.local`):

- `DATABASE_URL` — Supabase **transaction pooler** URL (port `6543`; used by Vercel serverless APIs & `/ws`; prepared statements disabled automatically).
- `SESSION_DATABASE_URL` — Supabase **session pooler / direct** URL (port `5432`; used by migrations, seeds, and the Railway worker).
- `SUPABASE_CA_CERT` — *(Optional)* Public Supabase Root CA PEM certificate (supports multiline or `\n`-escaped single-line PEM). When unset, the bundled `certs/supabase-ca.crt` (`Supabase Root 2021 CA`) is loaded automatically with `rejectUnauthorized: true`. Never set `NODE_TLS_REJECT_UNAUTHORIZED=0`.
- `REDIS_URL` — Upstash TLS Redis URL (`rediss://default:<password>@<host>:<port>`) for cross-instance WebSocket pub/sub. Make sure there is no duplicate `REDIS_URL=` prefix inside the value.
- `JWT_SECRET` — Random secret generated via `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
- `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` — OpenAI-compatible provider (used in Phase 2 for commentary, moderation, and grounded Ask).

---

## Windows PowerShell Quick Start

```powershell
# 1. Start local Postgres + Redis (optional, separate from Supabase)
docker compose up -d

# 2. Configure .env.local from template
Copy-Item .env.example .env.local

# 3. Apply idempotent krikbuzz schema migrations & seed 'demo' (never resets seq)
npm run db:migrate
npm run db:seed
npm run db:check

# 4. Run the always-on ball simulator worker (separate terminal)
npm run worker

# 5. Run Next.js + native WebSocket locally (requires Vercel CLI >= 54.14.2)
npm run dev:ws

# 6. Verify live HTTP & WebSocket contracts
$env:BASE_URL = "http://localhost:3000"
npm run test:contract
npm run test:ws
```

---

## Worker Deployment (Single Always-On Instance)

- **Railway (recommended):** Deploy the root [Dockerfile](Dockerfile) as a **single** service with **Serverless disabled**, inject `SESSION_DATABASE_URL` and `REDIS_URL`, and verify zero viewers still advance `demo` every 2.5s.
- **Vercel Daemon option:** Documented alternative for plans with continuous daemon capacity. Run **exactly one** option so workers do not overlap.
