# Krikbuzz Live

[Watch the demo match](https://krikbuzz-loki.vercel.app/) · [How it works](ARCHITECTURE.md)

Krikbuzz Live follows a simulated T20 between the Mumbai Mariners and Bengaluru Blaze. Open the match in two tabs, then take one offline for an over. When that tab reconnects, it asks for the deliveries it missed. You can compare the sequence numbers in both feeds to see how it caught up.

## Try it as a fan

The score, commentary and leaderboard are public. For predictions and chat, open **Sign in**, switch to signup and create a fan account. Pick a unique email and a password with at least eight characters, including a letter and a digit. Sign out and sign back in with those details to test login. Each reviewer gets an independent prediction history. There is no shared admin password.

For a local test login, register an account such as `reviewer@example.test` on a fresh database with a password you choose. For a local admin, set `ADMIN_EMAIL`, `ADMIN_NAME` and `ADMIN_PASSWORD` (12 or more characters) and run `npm run admin:bootstrap`. Use a dedicated test address because the script can promote an existing account and replace its password.

## What works and what to check

| Area | Implementation and verification |
| --- | --- |
| Score and history | The public demo returned match data and ordered deliveries. Wides and no-balls have a sequence number but do not advance the legal ball count. |
| Reconnection | A public socket resumed at 561 after disconnecting at 560. Test again after deployment with the commands below. |
| Fan and admin access | Signup creates a fan. The simulation endpoint checks the role on the server. Verify both roles in a test database. |
| Predictions | Select 0–5, 6–10 or 11+ before an over starts. An exact pick earns 10 points, a neighbouring bucket earns 3 and the other bucket earns 0. |
| Chat | A rolling limit allows five attempts per ten seconds. Moderation can reject abuse (422) or temporarily stop posting when the provider fails (503). |
| Commentary and questions | The score appears immediately. Commentary is labelled while AI is pending. Ask uses stored stats and can recognize common questions locally if the classifier fails. Live provider operation needs verification. |
| Scale and extras | Redis distributes events between processes. The 50-client sample alone does not establish two-instance operation or the one-second target. No claim of push, voice, offline PWA or AI highlights. |

## Run it locally

Use Node.js 22, npm, Docker Compose and a current Vercel CLI with WebSocket support. The active app runs from the repository root. The earlier Python experiment in `backend/` is independent.

```powershell
git clone https://github.com/Lokesh-Gnanam/Krikbuzz.git
Set-Location Krikbuzz
npm ci
docker compose up -d
Copy-Item .env.example .env.local
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Put the generated secret in `JWT_SECRET`. Edit [.env.example](.env.example)'s local copy with these development values. The password here belongs to the disposable Compose database only.

```dotenv
DATABASE_URL=postgresql://postgres:local_dev_only_password@127.0.0.1:5432/krikbuzz
SESSION_DATABASE_URL=postgresql://postgres:local_dev_only_password@127.0.0.1:5432/krikbuzz
REDIS_URL=redis://127.0.0.1:6379
```

For AI features, set `LLM_BASE_URL` (for example `https://api.groq.com/openai/v1`), `LLM_API_KEY` and `LLM_MODEL` to a model that supports JSON responses. With no provider, scoring continues, commentary jobs wait and chat moderation fails closed. Keep secrets in server environments. Use a separate development database and Redis instance.

```powershell
npm run db:migrate
npm run db:seed
npm run db:check
npm run worker
```

Leave the worker running. In a second terminal at the repository root, run `npm run dev:ws` with Vercel CLI 54.14.2 or later installed, or use `npx vercel@latest dev`. Follow the project linking prompts and open the printed URL. Keep local environment values separate from production.

## Verify a build

```powershell
npm run typecheck
npm run lint
npm test
npm run worker:build
npm run build
```

With the worker and app running, point the checks at the correct port. Run the load test on an environment you control.

```powershell
$env:BASE_URL = "http://localhost:3000"
npm run test:contract
npm run test:ws
npm run loadtest:ws
```

The HTTP check covers health, the demo listing and recent history. The socket check disconnects for six seconds, then requires contiguous replay and another delivery. The load test opens 50 sockets and briefly disconnects a subset. Check missing, duplicate and out-of-order counts, replay and the slowest live sample. Timestamp comparisons include clock differences between the test host and database.

## Deploy

- **Vercel** serves the Next.js app, API and `/ws` from the root. Enable Fluid compute. Set `DATABASE_URL` to the transaction pooler, plus `JWT_SECRET`, `REDIS_URL` and all three LLM variables.
- **Railway** runs one worker from the root Dockerfile with sleeping disabled. Use its default command. Set `SESSION_DATABASE_URL` to the session pooler, the same Redis database and the three LLM variables.
- **Supabase** holds the private `krikbuzz` schema. Run migrations and seed once against the intended database. The bundled CA supports certificate verification. If overriding it, use `SUPABASE_CA_CERT` with the complete PEM. Use a TLS Redis URL starting with `rediss://`.

Check that `current_seq` advances with all browsers closed. Monitor database size, Redis commands, AI quota and worker availability throughout the review period.

## AI usage log

Antigravity assisted with scaffolding, implementation and debugging. ChatGPT helped interpret deployment logs and plan the system. Codex reviewed the TypeScript source, patched reconnect handling, the favicon, scheduling and AI failure handling, added tests and revised the documentation. The runtime model has separate jobs for commentary, question classification and chat moderation. The [earlier log](AI_USAGE.md) includes work on the Python prototype.
