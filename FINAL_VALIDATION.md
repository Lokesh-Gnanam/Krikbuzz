# Krikbuzz Live — Final Validation Report

- **Repository:** https://github.com/Lokesh-Gnanam/Krikbuzz
- **Submitted Production URL:** https://krikbuzz-loki.vercel.app
- **Match:** `demo` (observed live at `seq 6520` → `6576`, `cycle 27`, `innings 2`)
- **Validation Date:** 2026-12-26 (IST)
- **Active Worker Observed:** `rep-92a25d05-0a60cda5a38e-0-0-1` (`DISTINCT_WORKERS_RECORDED: 1`)

---

## 1. Live Provider Probe & Benchmark (Phase 1 — Gemini OpenAI-Compatible)

**Previous Groq issue:** `HTTP 400 organization_restricted` (blocked all `3,241` AI commentary jobs, chat moderation, and LLM Ask).

**New Gemini key verified live (`https://generativelanguage.googleapis.com/v1beta/openai`):**

| Model | Task | HTTP | Latency | Tokens | Result |
| --- | --- | --- | --- | --- | --- |
| `gemini-4-hydrogen` | Ask JSON | `200` | `15,224 ms` | `202` | Valid JSON, **too slow** for live 10s Ask/Chat timeout |
| `gemini-2.5-flash` / `gemini-2.5-flash-lite` | All | `404` | `210–874 ms` | — | Not served on v1beta OpenAI endpoint |
| **`gemini-flash-lite-latest`** | **Ask JSON** | **`200`** | **`1,463 ms`** | **`53`** | **`{"intent":"top_scorer","innings":null}`** — **RECOMMENDED** |
| **`gemini-flash-lite-latest`** | **Moderation JSON** | **`200`** | **`4,413 ms`** | **`38`** | **`{"allow":true,"reason":"Casual sports commentary."}`** |
| **`gemini-flash-lite-latest`** | **Commentary JSON** | **`200`** | **`3,793 ms`** | **`141`** | Validated cleanly by `validateCommentaryLine()` (zero invented shots/numbers) |

**Required env update (on BOTH Vercel AND Railway/Render):**
- `LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`
- `LLM_API_KEY=<your Gemini API key>`
- `LLM_MODEL=gemini-flash-lite-latest`

---

## 2. Local Verification Results

| Check | Status | Actual Output |
| --- | --- | --- |
| `npm run worker:build` | **PASS** | Exit `0` (`dist/worker/`) |
| `npm run typecheck` | **PASS** | Exit `0` (`tsc --noEmit`) |
| `npm test` | **PASS** | **`36/36` passed across 5 test files** (incl. circuit breaker, all 11 Ask intents, verified Gemini commentary output, favicon ICO bytes, numeric sort) |
| `npm run lint` | **PASS** | Exit `0` (`0 errors, 0 warnings`) |
| `npm run build` | **PASS** | Next.js `15.5.31` clean build (15 routes + static `favicon.ico`) |
| Secret scan (`node scripts/scan-secrets.mjs`) | **PASS** | `0` potential secrets across Git history |

---

## 3. Live Production Evidence (Before Deploying Latest Local Changes)

| Check | Status | Actual Evidence |
| --- | --- | --- |
| `npm run test:contract` | **PASS** | `/api/health` (`200`), **`/favicon.ico` (`200, image/x-icon, 618 bytes`)**, `/api/matches` (`200`), `/balls?since=6488` (`200`), `/leaderboard` (`200`), unauth `/simulate` (`401`) |
| `npm run db:check` + SQL diagnostics | **PASS** | TLS verified (`certs/supabase-ca.crt`, `aws-1-ap-south-1.pooler.supabase.com:5432`), `RECENT_500_GAPS: 0`, `INVALID_RUNS_LT_EXTRAS: 0`, `DISTINCT_WORKERS_RECORDED: 1` |
| `npm run test:ws` | **PASS** | `8` strictly increasing balls (`6536..6543`) |
| `npm run loadtest:ws` (50 clients, 60s) | **PARTIAL** | **50/50 connected, Missing: `0`, Out-of-order: `0`, Unexplained disconnects: `0`**. **`Publish -> client`: p50=`211ms`, p95=`529ms`, p99=`584ms`, max=`925ms`, `>=1000ms = 0`**. **`Hub -> client`: p50=`57ms`, p95=`374ms`, p99=`429ms`, max=`770ms`, `>=1000ms = 0`**. Raw `db created_at -> client`: `p50=2038ms` (WAN SQL transaction RTT before `COMMIT` + Postgres `now()` = `BEGIN` time). `10` reconnect wire overlaps fixed in `scripts/loadtest-ws-50.ts` (capture `savedCursor` after close event finishes). |
| `POST /api/matches/demo/ask` (9 Qs) | **PASS (fallback)** | 7/7 supported Qs returned HTTP `200` with verified DB stats; weather & future refused cleanly (`503` while old Groq key was active on Vercel). |
| Live `ai_jobs` backlog | **BLOCKED (until `LLM_MODEL=gemini-flash-lite-latest` deployed)** | `failed=3241`, `pending=2502`, `completed=792`; top error = Groq HTTP 400. |

---

## 4. Key Code Upgrades Completed Locally

- **[src/lib/llm.ts](src/lib/llm.ts):** Added circuit breaker (opens `5m` on `401/403/404`, honors `429 Retry-After`, opens `30s` after 3 transient failures), reasoning-model budget safeguards, HTTP `400` retry fallback, fenced JSON extraction, safe metadata-only logging.
- **[src/lib/cricket/match-service.ts](src/lib/cricket/match-service.ts):** Batched 3× `player_innings_stats` upserts into 1 multi-row `INSERT`, switched `balls.created_at` to `clock_timestamp()` (actual insertion time instead of `BEGIN` time), returned `nextBallDueAtMs` for precise scheduling.
- **[src/worker/index.ts](src/worker/index.ts):** Sleeps precisely until `nextBallDueAtMs` (eliminating `500ms` polling overshoot).
- **[src/lib/ai/ask-intent.ts](src/lib/ai/ask-intent.ts) + [src/app/api/matches/[id]/ask/route.ts](src/app/api/matches/[id]/ask/route.ts):** Added **all 11 grounded intents** (`score`, `run_rate`, `required_run_rate`, `top_scorer`, `top_bowler`, `wickets`, `boundaries`, `recent_overs`, `last_delivery`, `partnership`, `chase_status`) + refusal of weather, future certainty, unknown stats, fabricate instructions, and prompt injection.
- **[scripts/loadtest-ws-50.ts](scripts/loadtest-ws-50.ts):** Fixed reconnect race by capturing `savedCursor` inside `prevSocket.once("close")`.
- **[src/app/api/matches/[id]/highlights/route.ts](src/app/api/matches/[id]/highlights/route.ts):** Bonus G2 grounded 3-highlight innings summary endpoint.

---

## 5. Production Readiness Verdict & Exact Manual Steps

**Verdict:** **READY ONCE TWO DASHBOARD SETTINGS ARE UPDATED + CHANGES PUSHED (do not push until you confirm competition rules allow post-submission updates).**

1. **Set `LLM_MODEL=gemini-flash-lite-latest`** (plus Gemini `LLM_BASE_URL` & `LLM_API_KEY`) on **Vercel AND your single active worker (Railway/Render)** — **do NOT use `gemini-4-hydrogen` (`15.2s` latency!)**.
2. **Confirm only ONE worker** (Railway *or* Render) runs `demo`, ideally placed in **`ap-south-1` (Mumbai/Singapore)** to cut DB transaction RTT from `~1.8s` to `< 100ms`.
3. **Commit & push** after confirming post-submission updates are permitted, then rerun:
   ```powershell
   $env:BASE_URL = "https://krikbuzz-loki.vercel.app"
   $env:WS_CLIENTS = "50"
   $env:DURATION_SECONDS = "120"
   npm run test:contract
   npm run test:ws
   npm run loadtest:ws
   ```
4. Confirm in Supabase SQL Editor that fresh `balls.commentary_status = 'ai'` rows are populating!
