# How Krikbuzz Live works

The score has to keep moving when nobody has the page open. That is why the simulator runs in a separate Railway process. The browser can disappear, the WebSocket can reconnect to a different instance and the AI provider can be slow. PostgreSQL still records the next ball.

```mermaid
flowchart TD
  F["Fan browser"] -->|"HTTP and WebSocket"| W["Next.js on Vercel"]
  W -->|"Snapshot, replay and fan actions"| D[("PostgreSQL")]
  S["Railway worker"] -->|"Commit delivery and queue job"| D
  S -->|"Publish after commit"| R["Redis pub/sub"]
  W -->|"Chat and admin events"| R
  R -->|"One subscription per active match per instance"| W
  W -->|"Moderation and question intent"| A["LLM provider"]
  S -->|"Commentary batch"| A
```

## Follow one delivery

1. [The worker](src/worker/index.ts) calls [the match service](src/lib/cricket/match-service.ts). The transaction locks the match row and checks the stored due time. Two workers waking together cannot both claim the same scheduled delivery.
2. The engine advances the innings, updates player figures and assigns a match-wide sequence number. It stores the ball, any prediction results and a commentary job in the transaction. A rollback leaves the previous score intact.
3. After commit, the worker publishes the event to Redis and records publication. A startup or recovery scan can retry an unpublished row. A crash between publication and marking the row can produce a duplicate, so sequence checks matter.
4. The [hub](src/lib/realtime/hub.ts) forwards the event to local sockets for that match. Each browser updates its score. The commentary worker later publishes a separate update keyed by sequence number.

The scheduled interval is 2.2 seconds. The worker sleeps until the database deadline so query time counts toward the interval. Slow commits, Redis outages and retries can still push a gap past three seconds.

## What happens when a train goes through a tunnel?

Suppose the last ball on a phone was 560. It reconnects to `/ws?matchId=demo&since=560`. The [socket route](src/app/ws/route.ts) subscribes first and buffers incoming events. It then reads the highest committed sequence, say 564, and pages through 561–564. If 564 and 565 both came through Redis during that query, the socket discards the second 564 and sends 565 once.

The browser tracks the last contiguous sequence. A gap or a silent stream triggers a reconnect. On the server, replay pages hold up to 200 balls, the live buffer holds 256 events and a slow socket is closed when queued bytes exceed 1,000,000. A fresh visit starts with a short snapshot. A returning socket can ask for older history.

## Data model

| Tables | What they own |
| --- | --- |
| `matches`, `match_cycles`, `innings` | The stable demo ID, current cursor, repeated T20 games, score, legal deliveries and chase target |
| `players`, `player_innings_stats` | Rosters and individual batting and bowling figures for each innings |
| `balls` | Ordered delivery history, score after each ball, publication marker and commentary |
| `users`, `predictions`, `chat_messages` | Accounts, scored picks and accepted messages. The leaderboard is a SQL view. |
| `ai_jobs`, `match_summaries` | Durable commentary work and reserved summary storage |

See [the migration](db/migrations/0001_init_krikbuzz.sql) for the constraints. A new game increments the cycle and keeps the sequence moving. A wide adds runs and consumes a sequence number. Six legal balls complete an over. For example, 3.2 overs means 20 legal balls, so 29 runs gives a run rate of 8.70.

## Predictions, login and chat

The predictions endpoint accepts one-based overs. It takes the same match lock as the simulator and checks for any delivery in that over, including an opening wide. A unique key on fan, match, cycle, innings and over stops duplicate picks. Settlement sums total runs including extras when the over or innings ends. A partial final over uses the runs actually scored.

Passwords are hashed with Argon2id. The API verifies Bearer tokens and checks roles on the server. The client cannot choose admin at signup. Redis applies a rolling chat limit using a sorted set and an atomic Lua script. When Redis is unconfigured there is a database rate limiter, but cross-process live delivery requires Redis. Moderation runs before an accepted message is saved and broadcast.

## Where the numbers come from

[Ask](src/app/api/matches/[id]/ask/route.ts) sends a question to a classifier. Its output must fit an allowed intent and innings. The app selects a parameterized query and formats the answer from the returned rows. For example, top scorer reads batting figures and includes tied leaders. The model never supplies a run total or SQL. During an outage a short list of exact question patterns still works. Unsupported questions get a refusal.

[Commentary](src/worker/ai-commentary.ts) claims up to six jobs at a time. Workers skip locked rows and can reclaim abandoned jobs after two minutes. Recent deliveries get priority. Output is checked against supplied numbers and a list of unsupported details. These checks cannot prove every sentence is accurate. Repeated failures produce a labelled factual fallback. If jobs remain pending, inspect the worker startup message and provider quotas before changing the database.

## What breaks first at 100,000 fans?

At a 2.2-second cadence, one match needs roughly 45,500 socket deliveries per second before chat or commentary. I would measure outbound bandwidth, per-instance memory and slow consumers first. Redis shares one event across hubs, but every hub still writes to its connected clients. A reconnect wave can also turn one database read into thousands of similar replay queries.

The next steps would be to distribute connections across more hubs, share short replay windows in memory and stagger reconnects. PostgreSQL would still own recovery. The unrestricted history endpoint can grow expensive with time, so new sessions use the bounded snapshot. These figures are estimates. A full-scale test is still needed.

## API map

| Request | Purpose |
| --- | --- |
| GET /api/health | Process health |
| POST /api/auth/signup and POST /api/auth/login | Issue token and user |
| GET /api/matches | List matches |
| GET /api/matches/:id/balls?since=N | Return all balls after N |
| GET /ws?matchId=demo&since=N | Upgrade to a native WebSocket |
| POST /api/matches/:id/predictions | Record innings, over and bucket |
| GET /api/matches/:id/leaderboard | Ranked fan scores |
| POST /api/matches/:id/chat | Moderate and publish text |
| POST /api/matches/:id/ask | Answer a supported question |
| POST /api/matches/:id/simulate | Admin-only delivery |
