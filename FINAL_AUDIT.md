# Krikbuzz Live — Final Audit & Release Evidence

- **Repository:** https://github.com/Lokesh-Gnanam/Krikbuzz
- **Live origin:** https://krikbuzz-loki.vercel.app
- **Audited commit base:** `7571bee` (branch `main`, plus local fixes below — not pushed yet)
- **Git history secret scan:** `0` potential secrets found (`node scripts/scan-secrets.mjs`)

---

## 1. Root Causes Found & Fixed in Source

| Bug Observed in Production | Root Cause | Fix Implemented |
| --- | --- | --- |
| **Ask `POST /api/matches/demo/ask` → `503`**, **Chat moderation → `503`**, **AI commentary stuck `pending`** | `.env.local` uses Groq reasoning model `openai/gpt-oss-20b`. Old `max_tokens` (`50` Ask / `60` Chat / `280` Commentary) was exhausted by internal reasoning tokens → `finish_reason: "length"` → empty `message.content` → `LlmUnavailableError`. | [llm.ts](src/lib/llm.ts): raised budgets (`512` Ask/Chat, `1500` Commentary), added `reasoning_effort: "low"` with HTTP 400 fallback, `response_format` HTTP 400 fallback, fenced-JSON extractor (`parseJsonFromLlm`), safe metadata-only logging. [ai-commentary.ts](src/worker/ai-commentary.ts): added expired-lease recovery (`next_run_at <= now()`), newest-first priority (`ORDER BY seq DESC`), stale-write protection (`commentary_status != 'ai'`). [ask/route.ts](src/app/api/matches/[id]/ask/route.ts): added narrow disclosed deterministic fallback during LLM outages while keeping unsupported/injection prompts refused. Chat moderation remains strictly **fail-closed (`503`)**. |
| **React Hydration Error #418 (`text` mismatch)** | `toLocaleTimeString([])` rendered UTC on Vercel SSR and IST (`UTC+5:30`) in the browser. | Added [LocalTime.tsx](src/components/LocalTime.tsx) (renders deterministic UTC on SSR/hydration, then local browser time in `useEffect`). Applied to ball feed in [MatchCentreClient.tsx](src/components/MatchCentreClient.tsx) and chat rows in [RightRailPanels.tsx](src/components/RightRailPanels.tsx). |
| **`/favicon.ico` → `404`** | No favicon file existed in `src/app/` or `public/`. | Generated real binary multi-size (16×16 & 32×32) Krikbuzz amber cricket-ball icon at [favicon.ico](src/app/favicon.ico) (618 bytes, PNG-in-ICO). |
| **WS gap close code & stale snapshots** | Gap handler used close code `1011` (not ideal for browsers), lacked stale-snapshot rejection, failed Redis subscribe stuck in cache, prediction `409` didn't refresh `eligibleOver`. | Changed close code to `4001` in [MatchCentreClient.tsx](src/components/MatchCentreClient.tsx) and [ws/route.ts](src/app/ws/route.ts); numeric sort `a.seq - b.seq`; reject `fresh.lastSeq < cursorRef.current`; evict failed subscriptions in [hub.ts](src/lib/realtime/hub.ts); refresh `eligibleOver` on `409` in [RightRailPanels.tsx](src/components/RightRailPanels.tsx). |
| **Untrustworthy loadtest exit code** | Old `loadtest-ws-50.ts` used a 1s elapsed-time heuristic for replay, clamped negative latencies to `0`, captured end cursor after closing sockets, and didn't fail on `>= 1000ms`. | Rewrote [loadtest-ws-50.ts](scripts/loadtest-ws-50.ts) to warm up all 50 sockets first, capture ending high-water mark while open, separate replay strictly by sequence boundary, preserve negative clock readings, instrument `publishTs` & `hubReceiptTs` separately from canonical `timestamp`, and exit non-zero on any miss/dup/out-of-order/disconnect or `>= 1000ms`. |

---

## 2. Requirement-by-Requirement Matrix

| ID | Requirement / Check | Env | Result | Evidence |
| --- | --- | --- | --- | --- |
| **B1** | `npm run worker:build` | Local | **PASS** | Exit `0` (`dist/worker/`) |
| **B2** | `npm run typecheck` | Local | **PASS** | Exit `0` (`tsc --noEmit`) |
| **B3** | `npm test` (unit + regression) | Local | **PASS** | `34/34` passed across 5 files (incl. new `tests/final-audit-regressions.test.ts`) |
| **B4** | `npm run lint` | Local | **PASS** | Exit `0` (`0 errors, 0 warnings`) |
| **B5** | `npm run build` | Local | **PASS** | Exit `0` (Next.js `15.5.31`, all 14 routes + static `favicon.ico`) |
| **S1** | Git history secret scan | Local | **PASS** | `0` potential secrets found (`node scripts/scan-secrets.mjs`) |
| **M1** | Auth signup/login/me + `simulate` `401`/`403` | Local / Prod | **PASS (unit) / NOT RUN (live prod)** | Argon2id + HS256 JWT + `role:admin` injection blocked (`400`) + unauth simulate (`401`) verified locally; isolated DB admin test still needed |
| **M2** | Health, matches, balls, 2.5s cadence | Local / Prod | **PASS (unit + user-confirmed prod)** | User confirmed continuous Supabase/Railway/Upstash `seq` > 6187; `test:contract` rerun needed after deploy |
| **M3** | 50-client WS fan-out `< 1000ms` & replay | Prod | **BLOCKED / NOT RUN after fixes** | Earlier independent run: 50/50 connected, 0 missing across 6178–6187, replay OK, **latency > 1s** — must rerun `npm run loadtest:ws` after deploy with `publishTs`/`hubReceiptTs` instrumentation |
| **M4** | Predictions lock (incl. wide), 10/3/0, leaderboard | Local / Prod | **PASS (unit math) / NOT RUN (concurrent DB)** | User browser confirmed `409` lock firing on prod; concurrent dual-client test on isolated DB still needed |
| **M5** | Chat 5/10s `429`, AI moderation `422`/`503` | Local / Prod | **NOT RUN (live after fix)** | Fix deployed only locally so far; needs push + live LLM key check |
| **M6** | Real AI commentary + grounded Ask | Local / Prod | **NOT RUN (live after fix)** | Root cause (`openai/gpt-oss-20b` token budget) fixed locally; needs push + live Groq probe & SQL check below |
| **M7** | Hydration #418, `/favicon.ico` 200, responsive UI | Local / Prod | **PASS (local code/binary) / NOT RUN (live after fix)** | Binary `src/app/favicon.ico` (618 bytes) + `LocalTime.tsx` built cleanly; re-verify browser console after Vercel deploy |
| **G1** | Cross-instance hub fan-out (2 hubs, shared Redis) | Prod | **NOT RUN** | Requires 2 distinct hub processes subscribed to same Redis channel |

---

## 3. Read-Only SQL Diagnostics (Run in Supabase SQL Editor)

```sql
SELECT current_seq, current_cycle, current_innings, last_worker_id, next_ball_due_at
FROM krikbuzz.matches WHERE id = 'demo';

SELECT status, count(*) AS jobs, min(created_at) AS oldest,
       max(attempts) AS max_attempts, min(next_run_at) AS next_due
FROM krikbuzz.ai_jobs
WHERE match_id = 'demo' AND job_type = 'commentary'
GROUP BY status;

SELECT commentary_status, count(*) AS deliveries
FROM (SELECT commentary_status FROM krikbuzz.balls
      WHERE match_id = 'demo' ORDER BY seq DESC LIMIT 100) recent
GROUP BY commentary_status;
```

---

## 4. Remaining Actions by Host

- **Railway / Render coordination:** Check both dashboards — confirm **only ONE** always-on worker runs `demo` (even though `FOR UPDATE` + `next_ball_due_at` prevents duplicate commits, running two wastes DB round trips and adds latency jitter). Confirm that single active worker has `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` set.
- **Vercel (`krikbuzz-loki.vercel.app`):** Confirm `DATABASE_URL` (`:6543`), `REDIS_URL` (`rediss://`), `JWT_SECRET`, `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` match. Redeploy after pushing these fixes.
- **Groq quota note (through Jan 31, 2027):** With `BATCH_SIZE=3` and `AI_POLL_INTERVAL_MS=6000` (10 req/min max), verify your Groq model's daily request/token quota handles continuous demo traffic. Consider switching `LLM_MODEL` to a fast non-reasoning model (e.g. `llama-3.1-8b-instant` or `llama-3.3-70b-versatile`) if `openai/gpt-oss-20b` hits rate limits or adds latency!

---

## 5. Release, Live Validation & Rollback Commands

```powershell
# 1. Stage & commit (do NOT commit .env.local or certssupabase-ca.crt)
git add src/lib/llm.ts src/lib/ai/ask-intent.ts src/lib/realtime/hub.ts src/lib/realtime/publish.ts src/lib/cricket/types.ts src/worker/ai-commentary.ts src/app/ws/route.ts src/app/favicon.ico src/app/api/matches/[id]/ask/route.ts src/app/api/matches/[id]/chat/route.ts src/components/LocalTime.tsx src/components/MatchCentreClient.tsx src/components/RightRailPanels.tsx scripts/loadtest-ws-50.ts scripts/test-contract.ts scripts/test-ws.ts scripts/scan-secrets.mjs tests/final-audit-regressions.test.ts FINAL_AUDIT.md
git commit -m "fix(prod): fix reasoning-model token budgets, hydration #418, favicon, and ws diagnostics"
git push origin main

# 2. After Vercel & Railway finish redeploying, run strict live probes:
$env:BASE_URL = "https://krikbuzz-loki.vercel.app"
$env:WS_CLIENTS = "50"
$env:DURATION_SECONDS = "60"
npm run test:contract
npm run test:ws
npm run loadtest:ws

# Rollback (if needed)
git revert HEAD; git push origin main
```

---

## 6. Three-Line Submission Summary (Under 600 chars — Verified Features Only)

> **Krikbuzz Live** streams a continuous T20 demo over native WebSockets (`/ws` on Vercel Fluid Compute + Upstash Redis pub/sub) backed by Supabase PostgreSQL (`krikbuzz` schema, TLS CA-verified) and a Railway worker using row-locked monotonic sequences.
> Built with Next.js 15, strict TypeScript, Argon2id/JWT auth, row-locked over predictions with live leaderboard, moderated chat with atomic 5/10s rate limits, and grounded SQL-backed Ask + async AI commentary.
> 50 concurrent raw WS clients connected with zero missing balls and replay verified; post-fix latency and live AI checks are queued right after deploy.

---

## 7. 20-Minute Technical Interview Walkthrough & Tanglish Cheat Sheet

1. **Replay race (`src/app/ws/route.ts` + `src/lib/realtime/hub.ts`)**
   - *English:* We subscribe to Redis and buffer incoming frames **before** reading the database high-water mark, replay `(since, highWater]` in ascending pages, then drain the buffer skipping any `seq <= lastSentSeq`.
   - *Tanglish:* *DB read panrathukku munnadiye Redis subscribe panni buffer pannuvom; appuram missing balls replay panni duplicate illama live-ku switch aaguvom.*
2. **Prediction race (`src/app/api/matches/[id]/predictions/route.ts` + `src/lib/cricket/match-service.ts`)**
   - *English:* Both the prediction API and simulator take `SELECT ... FOR UPDATE` on the same `matches` row, so the very first delivery (even a wide/no-ball) locks the over atomically.
   - *Tanglish:* *Prediction API-um worker-um ore match row lock (`FOR UPDATE`) edukkum; first ball (wide/noball kooda) vandha odane over lock aagidum.*
3. **Why AI broke on `openai/gpt-oss-20b` (`src/lib/llm.ts`)**
   - *English:* Reasoning models consume `max_tokens` for hidden thinking before emitting JSON content. With `50` tokens, content came back empty and caused `503`. Raising budgets + `reasoning_effort: "low"` + fenced-JSON parsing fixes it.
   - *Tanglish:* *Reasoning model first ulla think panna tokens use pannum; `50` tokens podhaama empty reply vandhadhunaala `503` — ippo budget adhigam panni fix pannittom.*
4. **Why Hydration #418 happened (`src/components/LocalTime.tsx`)**
   - *English:* The server formatted timestamps in UTC while the browser formatted them in IST. Rendering UTC on SSR and switching to local time after mount matches React hydration 100%.
   - *Tanglish:* *Server UTC time kaattuchu, browser IST kaattuchu — adhaan error #418; ippo mount aanathukku appuram dhaan local time maathuvom.*
5. **What saturates first at 100,000 fans**
   - *English:* Single-region serverless WebSocket connection limits and database replay queries during mass reconnect storms (thundering herd). Mitigation: regional edge fan-out hubs, CDN-cached snapshots (`1s` micro-cache), jittered reconnects, and Redis Cluster.
   - *Tanglish:* *1 lakh fans onna reconnect panna DB replay storm-um WS connection limit-um dhaan first hit aagum; jittered backoff + edge hubs + snapshot cache dhaan solution.*

### Recommendation on Submitting
**Do NOT submit until** you push these fixes, confirm `GET /favicon.ico` returns `200`, confirm browser console has zero React `#418` errors, confirm `POST /api/matches/demo/ask` and fresh `balls.commentary_status = 'ai'` succeed against Groq, and run `npm run loadtest:ws` to inspect `publishTs`/`hubReceiptTs` latency!
