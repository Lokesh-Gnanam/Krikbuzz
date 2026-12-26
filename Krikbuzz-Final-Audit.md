# Krikbuzz Live | Final audit, repairs and submission rehearsal

You are my senior full-stack pair programmer for a solo hiring challenge. Work inside the existing Krikbuzz repository in Antigravity CLI. Execute the checks, diagnose failures, edit the code, add regression tests, run them and update the documentation. Do not stop at an audit plan. Keep changes small enough for me to explain in my 20-minute walkthrough.

- Public repo: https://github.com/Lokesh-Gnanam/Krikbuzz
- Candidate submission origin: https://krikbuzz-loki.vercel.app
- Match: demo
- Hosts reported by the developer: Vercel, Render and Railway. Verify their actual roles.
- Submission closes 27 December 2026 at 11:59 PM IST. The live URL must work unattended through 31 January 2027.

## 1. Establish which revision and services are live

Run git status --short, git branch --show-current, git rev-parse HEAD and git log -5 --oneline. Fetch origin/main when possible and compare local changes without resetting anything. Inspect package.json, the active Next.js src/ tree, Dockerfile, deployment configs, db/migrations, .env.example, scripts, tests and docs. The public branch previously inspected was d9cd3f4. Check whether the earlier Krikbuzz.patch changes are present. If the patch is available, inspect its diff and use git apply --check and git apply --reverse --check to determine whether it applies or was already applied. Preserve newer local work. Never apply it twice. Implement any missing fixes yourself if the file is unavailable.

Use available authenticated tools read-only to inspect service names, deployed commit IDs, start commands, replica counts, regions, health and environment variable names. Never print secrets, connection URLs with credentials, customer messages, service tokens or private environment files. Check whether Render and Railway run the same simulator. Identify one authoritative writer for demo or prove that the database lock and due-time gate prevent duplicate commits across replicas. Confirm which process consumes AI jobs and whether both deployments point to the same intended database and Redis namespace. Do not blindly disable either host. If a host is inaccessible, finish independent work and ask only for the non-secret service name, start command, region or deployment URL needed.

Use a dedicated test database and separate Redis namespace for mutating integration tests. Never reset production, run a second local production worker, rotate credentials, change paid plans, post test abuse publicly or modify real users. Preserve TLS verification and the exact API. Do not push or deploy without permission. If release permission is missing, prepare the reviewable changes and exact release commands. Never submit the locked competition form.

## 2. Fix demonstrated failures first

Earlier observations are leads to retest. The homepage, health, matches and leaderboard returned 200. The favicon returned 404. Asking "Who is the top scorer?" returned 503. All 52 sampled balls from 6113 through 6164 had commentaryStatus pending. The socket accepted 50 clients. The one-second requirement still needs reliable measurement.

### AI commentary, Ask and moderation

Inspect src/lib/llm.ts, src/worker/index.ts, src/worker/ai-commentary.ts, src/lib/ai/commentary-validator.ts and the ask and chat routes. Trace one new sequence from insertion to job claim, LLM response, validation, database update, Redis event and browser replacement. Report exactly where it stops.

Check LLM_BASE_URL, LLM_API_KEY and LLM_MODEL separately on the API and active worker. Log only configured/missing flags, model, HTTP status, safe error class, duration and retry time. Check model availability, JSON format support, budget for reasoning and output tokens, timeouts, 401/403, 429 and daily quotas. Use a small genuine structured-response probe from the same runtime when authorized. Never expose the provider response body in public errors. The existing classifier and moderator used small token limits. Verify finish reasons before changing them.

Run these read-only diagnostics on the intended database if available. Otherwise give them to me as a single SQL block.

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

Keep scoring independent from model latency. Recover expired processing jobs with a bounded lease and reject stale writes. Make claims and completion idempotent. Give recent balls timely service while draining backlog fairly. Never delete history to make metrics look good. Retry transient failures with backoff, respect provider limits and prevent unlimited retries. Keep factual fallbacks clearly labelled. Prove fresh commentary is actually AI-generated and persists after reload. For each sampled ball, check names, runs, wickets, extras and any numeric claims against that ball. Do not present fallback text as a passing AI test.

For Ask, use a strict allowed intent and parameterized SQL. Render numbers from a consistent database snapshot. Test top scorer, ties, current run rate, wickets, target, an innings that has not started, weather and a future result. Refuse unsupported questions. Provide a narrow, disclosed deterministic fallback for common supported questions during provider outages. Test model-backed answers separately from fallback. Verify abuse is blocked before storage and broadcast, and moderation fails closed during outages.

### Favicon and connection failures

Use the existing Krikbuzz brand mark to produce a real favicon in src/app/favicon.ico or public/favicon.ico. Avoid conflicting routes. Check GET /favicon.ico returns 200, an image MIME type and decodable image bytes. Trace ERR_CONNECTION_CLOSED in browser Network logs to the exact URL, method, initiator and close code. Separate a third-party request from failed API calls and WebSocket closures. Do not suppress errors or assume every closure is a socket problem.

Inspect src/components/MatchCentreClient.tsx, src/app/ws/route.ts, src/lib/realtime/hub.ts and src/lib/queries/matches.ts. Use a valid browser close code such as 4001 for a detected gap. Keep one socket per tab. Add bounded reconnect backoff with jitter, cleanup and stale-connection recovery. Advance only the last contiguous cursor. Reject stale snapshots, sort sequence numbers numerically across 99/100 and 999/1000, and bound snapshot deliveries to its cursor. Refresh missed commentary and social state. Verify slow consumers cannot block others, failed Redis subscriptions can retry, and a missing buffered delivery cannot silently skip ahead.

## 3. Prove the core requirements against the submitted origin

Keep a table with requirement, test, environment, commit, expected result, actual result and evidence. Use PASS, FAIL, BLOCKED or NOT RUN. Never mark a local test as a production pass. Include exact HTTP status and response shape, not just a green page.

- M1, 10 points. POST /api/auth/signup with email, password and name. POST /api/auth/login with email and password. Require token and user, secure password hashing, verified Bearer tokens and server-controlled fan/admin roles. Test duplicate signup, incorrect credentials and role injection. POST /api/matches/demo/simulate must return 401 without authentication and 403 for a fan. Test admin success on an isolated match.
- M2, 12 points. GET /api/health must return exactly {"status":"ok"}. GET /api/matches must include demo. GET /api/matches/demo/balls?since=N must return {"balls":[...]} with every later ball in ascending order. Check every gap, legal-ball arithmetic, wides, no-balls, strike changes, wickets, run rate, chase completion, innings transitions and monotonic sequence across cycle restarts. Verify one new committed ball at least every three seconds even without viewers. Report maximum gap and count above three seconds. Keep a persisted due time, budget for database work and avoid overlapping ticks.
- M3, 20 points. Run the two tests below. Do not substitute polling for /ws.
- M4, 15 points. POST /api/matches/demo/predictions with innings, over and bucket. Verify 0-5, 6-10 and 11+, invalid inputs, exact eligible over, first-delivery lock including an opening wide, two concurrent submissions by one fan and one settlement per pick. Verify 10 for exact, 3 for adjacent, 0 otherwise. Check GET /api/matches/demo/leaderboard and that another browser receives the update without refresh.
- M5, 10 points. POST /api/matches/demo/chat with text. Test two clients, match isolation, history after reload, five allowed messages in a rolling ten seconds, 429 for the sixth and recovery after the window. Use a separate isolated user to verify AI rejection with HTTP 422 and zero storage or broadcast.
- M6, 18 points. Validate real AI commentary and POST /api/matches/demo/ask with question returning {"answer":"..."}. Document sample sequences, provider success, pending age and factual comparisons. Provider outages and hardcoded answers cannot count as success.
- M7 and engineering, 15 points. Use a signed-out browser session at 360, 390, 768 and 1440 px. Test score, prediction, leaderboard, chat, login, Ask, keyboard controls, screen-reader labels, reduced motion, loading, empty, failure, offline and reconnect states. Preserve the current design. Fix broken interactions, horizontal overflow and layout jumps.

## 4. Make the realtime test trustworthy

Review scripts/test-contract.ts, scripts/test-ws.ts and scripts/loadtest-ws-50.ts before trusting their exit codes. The previous harness could return success despite slow messages, read the ending cursor after closing clients and classify replay using a one-second heuristic.

1. Fan-out test. Get a recent snapshot. Open exactly 50 native WebSockets at /ws?matchId=demo&since=<seq> on the submitted domain. Warm up all clients, then observe at least 60 seconds of uninterrupted live delivery. Record initial connection time separately. Capture the ending high-water mark while sockets remain open. Allow a bounded drain period. Compare each client to the complete database-backed HTTP history within the same sequence range, including deliveries missed by all clients. Require strictly increasing integer seq and type "ball". Fail on duplicate, missing, out-of-order or empty samples, unexplained disconnects, or any measured live latency at or above 1000 ms. Report count, min, p50, p95, p99, max, per-sequence arrival spread and number over the threshold. A percentile alone cannot establish a pass.
2. Reconnect test. Disconnect ten of the clients for six to ten seconds. Save each cursor. Reconnect from that exact cursor. Compare the missing range with REST and require every missed ball in order before continuing live. Cover a live event arriving during replay and a reconnect to another hub. Use known sequence boundaries for replay, not elapsed time alone.
3. Measure accurately. Preserve original ball timestamps. A database transaction start timestamp, commit completion, publish, hub receipt and browser receipt are distinct. Instrument the intervals with sequence IDs. Estimate clock offset and uncertainty. Report raw end-to-end measurements and publish-to-client measurements separately. Never subtract a guessed constant, clamp negative clock readings to zero, or call inter-client spread latency. If timing uncertainty crosses the threshold, mark the finding inconclusive and rerun from a clock-synchronized host.
4. If slow, measure worker-to-Postgres round trips, region placement, Redis publication, subscriber readiness, socket queues and reconnect storms. Prioritize the measured bottleneck. Keep AI off the delivery path. Repeat identical checks after each fix.

## 5. Release and prepare me for the interview

Run npm ci with the committed lockfile, npm run typecheck, npm run lint, npm test, npm run worker:build and npm run build. Use the actual package scripts. Add regression tests for repaired failures. On an authorized, isolated environment test mutations, roles and concurrency. On the final domain rerun public checks and explicitly authorized fan flows. For Windows PowerShell use:

```powershell
$env:BASE_URL = "https://krikbuzz-loki.vercel.app"
$env:WS_CLIENTS = "50"
$env:DURATION_SECONDS = "60"
npm run test:contract
npm run test:ws
npm run loadtest:ws
```

Keep production tests bounded. Run one load test at a time. Check HTTP history size as the demo accumulates data. Verify the URL is reachable without dashboard authentication and with the developer laptop off. Estimate PostgreSQL storage, Redis commands, provider requests/tokens, service sleep settings and billing headroom through January 31. Flag any assumption requiring the account owner to verify. Never promise future uptime.

Verify G1 by proving fan-out across two distinct hub instances using shared Redis. Two deployed services alone do not establish that. Check G2 for a grounded three-highlight innings summary. Test push, offline scorecard and voice only if implemented. Complete mandatory fixes before adding optional features.

Review the full public Git history for accidentally committed secrets using a redacting scanner. Report only affected filenames and commit IDs. Check that README.md, ARCHITECTURE.md, .env.example and the AI usage log are committed and accurate. Include setup, safe reviewer access, test commands, actual feature status, architecture diagram, data model, trade-offs and known limitations. No real passwords in the repo. Keep the writing direct and specific to this application.

Deliver a short FINAL_AUDIT.md with pass/fail evidence, exact remaining actions by host, a reviewed diff summary, deployment and rollback commands, and a clear recommendation on whether to submit. Give me exactly three lines under 600 characters based only on verified features. Prepare a 20-minute walkthrough tied to actual files, including one replay trace, one grounded AI answer, one prediction race, and what you expect to saturate first at 100,000 fans. Give me short interview answers in simple English and a one-line Tanglish explanation for each. Start working now.
