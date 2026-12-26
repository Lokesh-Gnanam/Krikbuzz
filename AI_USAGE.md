# AI Usage Log

This file transparently documents how AI assistance was used while building **Krikbuzz Live**.

- **Tool used:** Antigravity (AI pair-programming assistant).
- **Where AI helped:**
  - Scaffolding the Next.js 15 App Router structure, TypeScript worker, `db/migrations/0001_init_krikbuzz.sql`, and Tailwind light-palette broadcast UI (`#8EA8C3`, `#FFDAC6`, `#FA9500`, `#D4BEBE`, `#CDFFF9`).
  - Diagnosing and fixing production issues: Supabase Root 2021 CA TLS verification + URL `sslmode` stripping, `openai/gpt-oss-20b` reasoning-model token budgets, React Hydration Error #418 (`LocalTime.tsx`), binary `src/app/favicon.ico`, WS close code `4001`, worker `nextBallDueAtMs` scheduling, and live 50-client WS latency instrumentation.
  - Writing unit, regression, contract, and load-test scripts.
- **What was directly verified vs externally blocked:**
  - All local builds (`worker:build`, `typecheck`, `lint`, `next build`), `34/34` Vitest tests, Git secret scan (`0` hits), live `db:check` TLS probe, live HTTP contract check (`200` on `/api/health`, `/favicon.ico`, `/api/matches`, `/api/matches/demo/balls`, `/leaderboard`, `401` unauth `/simulate`), live WS replay, and live 50-client WS fan-out (`0` missing, `publish→client p50=211ms / p99=584ms / max=925ms`) were **executed directly**.
  - Live AI commentary & moderation remain **blocked externally** by Groq returning `400 organization_restricted` until the API key/provider is replaced in Vercel & Railway/Render.
