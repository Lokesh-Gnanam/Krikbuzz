# Krikbuzz Live — Progress Checklist

> Spec source: `Krikbuzz-Antigravity.md`  
> Note: An earlier FastAPI scaffold exists in `backend/` and is preserved untouched per instructions. The active application follows `Krikbuzz-Antigravity.md`: **Next.js App Router + strict TypeScript + `ws` / `@vercel/functions` + Supabase PostgreSQL (`krikbuzz` schema) + TLS Redis + independent TypeScript worker**.

## Phase 1 — Foundation, Schema, Working Live Path & Brand UI
- [x] Inspect repository, Git state, Node (`v24.14.1`), npm (`11.11.0`), and official `@vercel/functions` `upgradeWebSocket` docs
- [x] Update `.gitignore` and `.env.example` (exact 7 empty server-only variables)
- [ ] Initialize Next.js App Router + strict TypeScript + Tailwind CSS + Lucide + `@vercel/functions` + `ws` + `pg` + `ioredis` + `argon2` + `jose` + `zod` + `tsx` + `vitest`
- [ ] Create `docker-compose.yml` for local PostgreSQL + Redis development/testing
- [ ] Write versioned SQL migration (`db/migrations/0001_init_krikbuzz.sql`) with `krikbuzz` schema, ledger table, limited runtime privileges, compact `balls` store, unique `(match_id, seq)`, and leaderboard view
- [ ] Build `npm run db:migrate`, `npm run db:check`, and `npm run db:seed` (seeds `demo` only if absent, never resets `seq`)
- [ ] Build shared cricket scoring & simulation library (`src/lib/cricket/`)
- [ ] Build independent TypeScript worker (`src/worker/index.ts`, `npm run worker`) + production `Dockerfile` for Railway
- [ ] Implement core endpoints: `GET /api/health` (exact `{"status":"ok"}`), `GET /api/matches`, `GET /api/matches/[id]/balls?since=seq`, `GET /ws` (native WebSocket upgrade + replay-safe Redis pub/sub hub)
- [ ] Build distinctive light-theme mobile-first Krikbuzz UI using `#8EA8C3`, `#FFDAC6`, `#FA9500`, `#D4BEBE`, `#CDFFF9` with original cricket seam SVG mark, stadium arcs, tabular digits, sticky mobile score bar, 5 bottom tabs, and desktop rail
- [ ] Add unit & integration tests, run `lint`, `typecheck`, `test`, and `build`

## Phase 2 — Auth, Predictions, Leaderboard, Chat, Ask & AI Commentary
- [ ] `POST /api/auth/signup`, `POST /api/auth/login` (Argon2id + JWT), private admin bootstrap
- [ ] `POST /api/matches/[id]/simulate` (admin only, 401/403 enforced, shared transaction)
- [ ] `POST /api/matches/[id]/predictions` & `GET /api/matches/[id]/leaderboard` (row-locked over validation, illegal-ball lock, 10/3/0 scoring)
- [ ] `POST /api/matches/[id]/chat` (atomic 5/10s rate limit, LLM moderation fail-closed 503 / 422)
- [ ] `POST /api/matches/[id]/ask` (allowlisted intent classification + deterministic parameterized SQL facts)
- [ ] Durable async AI commentary worker (`type: "commentary"` keyed by `seq`)

## Phase 3 — Verification, Load Testing, Polish & Docs
- [ ] Playwright responsive visual inspection (360, 390, 768, 1440 px) + reduced motion + keyboard nav
- [ ] Contract & WS integration tests (`npm run test:contract`, `npm run test:ws`) + 50-client WS load script
- [ ] Grounded AI highlights, offline PWA shell + stale score, voice Ask fallback
- [ ] Complete `README.md`, `ARCHITECTURE.md` (Mermaid + 100k-fan scaling + capacity estimate), and 20-min walkthrough guide
