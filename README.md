# Krikbuzz Live

A production-oriented real-time cricket match centre built with **FastAPI**, **PostgreSQL (Supabase)**, **SQLAlchemy 2.0**, **Alembic**, **WebSockets**, **Redis Pub/Sub**, **React + TypeScript + Vite + Tailwind CSS + shadcn/ui**, and an asynchronous **AI commentary/Q&A worker** (Gemini or Groq).

> **Build Status:** Currently at **Phase 1** (repository foundation, relational schema, Alembic migration, JWT + Argon2id authentication, server-side RBAC, and health probe). Features from Phases 2–5 are **not yet implemented** and are tracked transparently below.

---

## Implementation Status

| Phase | Scope | Status |
| --- | --- | --- |
| **Phase 1** | Repo setup, config, SQLAlchemy models, Alembic migration `0001_initial_schema`, Argon2id + JWT auth (`signup`, `login`, `me`), server-side RBAC (`user` / `admin`), `GET /api/health`, `GET /api/admin/diagnostics`, pytest suite | **Completed & tested (24/24 pytest; verified on SQLite, Postgres pending env)** |
| **Phase 2** | Match/ball read APIs (`GET /api/matches`, `GET /api/matches/{id}/balls?since=seq`), predictions, leaderboard, chat REST endpoints | Planned |
| **Phase 3** | Lease-protected ball simulator (`demo`, 2.5s cadence, monotonic sequence numbers across restarts), Redis pub/sub hub, `WebSocket /ws?matchId=id&since=seq` with ordered reconnect replay, `POST /api/matches/{id}/simulate` (admin only) | Planned |
| **Phase 4** | Asynchronous AI worker (`POST /api/matches/{id}/ask`, Gemini/Groq switchable provider, non-blocking live score path) | Planned |
| **Phase 5** | React + TypeScript + Tailwind + shadcn/ui mobile-first match centre UI (`#0B1120` navy theme), k6 load tests, deployment guide | Planned |

---

## Repository Structure

```text
Krikbuzz-/
├── .env.example                 # Safe environment variable template
├── .gitignore
├── README.md
├── ARCHITECTURE.md              # Architecture decisions & data flow
├── AI_USAGE.md                  # Honest record of AI-assisted engineering
├── backend/
│   ├── alembic.ini
│   ├── alembic/
│   │   ├── env.py
│   │   └── versions/
│   │       └── 0001_initial_schema.py
│   ├── app/
│   │   ├── main.py              # FastAPI app factory
│   │   ├── core/                # Settings, Argon2/JWT security, logging, RBAC deps
│   │   ├── db/                  # SQLAlchemy Base, engine & session management
│   │   ├── models/              # Normalized ORM schema for all phases
│   │   ├── schemas/             # Pydantic v2 request/response contracts
│   │   ├── services/            # Business logic (auth_service in Phase 1)
│   │   ├── api/                 # Versioned route modules (/api/*)
│   │   ├── simulator/           # Phase 3: ball simulator
│   │   ├── realtime/            # Phase 3: WebSocket hub + Redis pub/sub
│   │   └── ai_worker/           # Phase 4: async Gemini/Groq worker
│   ├── requirements.txt
│   ├── requirements-dev.txt
│   └── tests/                   # Pytest + HTTPX test suite
├── frontend/                    # Phase 5: React + TypeScript + Vite app
└── loadtests/                   # Phase 5: k6 scripts
```

---

## Local Setup (Phase 1 — Backend)

### 1. Create virtual environment & install dependencies

```bash
cd backend
python -m venv .venv

# Windows PowerShell
.venv\Scripts\Activate.ps1

# macOS / Linux
source .venv/bin/activate

pip install -r requirements-dev.txt
```

### 2. Configure environment variables

Copy `.env.example` to `.env` at the repository root and set `DATABASE_URL` and a strong `JWT_SECRET_KEY`:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

### 3. Run database migrations

```bash
cd backend
alembic upgrade head
```

### 4. Start the API server

```bash
cd backend
uvicorn app.main:app --reload --port 8000
```

Open interactive API docs at `http://localhost:8000/docs`.

### 5. Run automated tests

```bash
cd backend
pytest -v
```

---

## Implemented Phase 1 Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Real DB connectivity check (+ Redis check when `REDIS_ENABLED=true`) |
| `POST` | `/api/auth/signup` | Public | Register a new `user` (ignores any client-supplied role) |
| `POST` | `/api/auth/login` | Public | Verify Argon2id password hash and issue signed JWT |
| `GET` | `/api/auth/me` | Bearer JWT | Return current authenticated user profile |
| `GET` | `/api/admin/diagnostics` | Bearer JWT (`admin`) | Admin-only live table counts & safe runtime metadata |
