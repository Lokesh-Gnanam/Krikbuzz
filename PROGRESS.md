# Krikbuzz Live — Progress Checklist

> Spec source: `Krikbuzz-Antigravity.md`  
> Note: An earlier FastAPI scaffold exists in `backend/` and is preserved untouched per instructions. The active application follows `Krikbuzz-Antigravity.md`: **Next.js 15 App Router + strict TypeScript + `@vercel/functions@3.13.0` `upgradeWebSocket` + `ws` + Supabase PostgreSQL (`krikbuzz` schema) + TLS Redis + independent TypeScript worker**.

## Phase 1 — Foundation, Schema, Working Live Path & Brand UI
- [x] Inspect repository, Git state, Node (`v24.14.1`), npm (`11.11.0`), Docker binary, and official `@vercel/functions` `upgradeWebSocket` API (`3.13.0`)
- [x] Update `.gitignore` and `.env.example` (exact 7 empty server-only variables: `DATABASE_URL`, `SESSION_DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`)
- [x] Initialize Next.js App Router + strict TypeScript + Tailwind CSS v4 + Lucide + `@vercel/functions` + `ws` + `pg` + `ioredis` + `zod` + `tsx` + `vitest` (`417 packages`)
- [x] Create `docker-compose.yml` for local PostgreSQL + Redis development/testing
- [x] Write versioned SQL migration (`db/migrations/0001_init_krikbuzz.sql`) with unexposed `krikbuzz` schema, migration ledger, explicit least-privilege grants, compact `balls` store, unique PK `(match_id, seq)`, and `krikbuzz.leaderboard` view
- [x] Build `npm run db:migrate`, `npm run db:check` (includes disk + index growth), and `npm run db:seed` (seeds `demo` only if absent, never resets `seq`)
- [x] Build shared cricket scoring & simulation engine (`src/lib/cricket/types.ts`, `engine.ts`, `demo-rosters.ts`, `match-service.ts`)
- [x] Build independent TypeScript worker (`src/worker/index.ts`, `npm run worker`, `npm run worker:build`) + production `Dockerfile` & `.dockerignore` for Railway
- [x] Implement core endpoints: `GET /api/health` (exact `{"status":"ok"}`), `GET /api/matches`, `GET /api/matches/[id]/balls?since=seq`, `GET /api/matches/[id]/snapshot`, and `GET /ws` (native WebSocket upgrade + subscribe-buffer-replay hub)
- [x] Build distinctive light-theme mobile-first Krikbuzz UI using `#8EA8C3`, `#FFDAC6`, `#FA9500`, `#D4BEBE`, `#CDFFF9` with original cricket seam SVG mark, stadium arcs, tabular digits, sticky mobile score bar, 5 bottom tabs, and desktop 2/3 + 1/3 layout
- [x] Add unit & route tests (`tests/cricket-engine.test.ts`, `tests/health-route.test.ts`) + live probe scripts (`scripts/test-contract.ts`, `scripts/test-ws.ts`)
- [x] Verify `npm run worker:build`, `npm run typecheck`, `npm test` (15/15), `npm run lint` (0 errors, 0 warnings), and `npm run build`
- [ ] **Awaiting credentials / running DB:** Run `npm run db:migrate`, `npm run db:seed`, `npm run db:check`, start `npm run worker`, run `npm run test:contract` & `npm run test:ws` with `vercel dev` (`>=54.14.2`)

## Phase 2 — Auth, Predictions, Leaderboard, Chat, Ask & AI Commentary
- [ ] `POST /api/auth/signup`, `POST /api/auth/login` (Argon2id + JWT), private admin bootstrap
- [ ] `POST /api/matches/[id]/simulate` (admin only, 401/403 enforced, shared transaction)
- [ ] `POST /api/matches/[id]/predictions` & `GET /api/matches/[id]/leaderboard` (row-locked over validation, illegal-ball lock, 10/3/0 scoring)
- [ ] `POST /api/matches/[id]/chat` (atomic 5/10s rate limit, LLM moderation fail-closed 503 / 422)
- [ ] `POST /api/matches/[id]/ask` (allowlisted intent classification + deterministic parameterized SQL facts)
- [ ] Durable async AI commentary worker (`type: "commentary"` keyed by `seq`)

## Phase 3 — Verification, Load Testing, Polish & Docs
- [ ] Playwright responsive visual inspection (360, 390, 768, 1440 px) + reduced motion + keyboard nav
- [ ] Full integration & 50-client WS replay/latency test against explicitly supplied `BASE_URL`
- [ ] Grounded AI highlights, offline PWA shell + stale score, voice Ask fallback
- [ ] Complete `ARCHITECTURE.md` (Mermaid + 100k-fan bottlenecks + monthly capacity estimates) and 20-min interview walkthrough
