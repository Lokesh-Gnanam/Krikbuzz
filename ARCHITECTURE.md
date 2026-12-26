# Krikbuzz Live — System Architecture

## 1. High-Level Topology

```text
React + TS + Vite Frontend
   │  REST (HTTPS + Bearer JWT)          WebSocket (/ws?matchId=id&since=seq)
   ▼                                     ▼
FastAPI API Service ◄──────────────► Realtime Hub (per-match fan-out)
   │                                     ▲
   │ SQLAlchemy 2.0                      │ Redis Pub/Sub (cross-instance fan-out)
   ▼                                     │
PostgreSQL (Supabase) ◄──────────────────┼── Ball Simulator (lease + fencing token)
   │  (source of truth, monotonic seq)   │
   ▼                                     │
Async AI Worker (Gemini / Groq) ─────────┘ (never blocks live ball pipeline)
```

---

## 2. Core Architectural Invariants

1. **Persist before broadcast** (Phase 3): Every delivery is committed to PostgreSQL `balls` inside a transaction with a unique `(match_id, seq)` constraint *before* publishing to Redis/WebSockets. Clients can always recover from DB even if a pub/sub packet is dropped.
2. **Monotonic sequence numbers across restarts** (Phase 3): `matches.current_seq` tracks the highest persisted delivery sequence for a match. Restarts read the database high-water mark (`MAX(seq)` / `matches.current_seq`) instead of resetting an in-memory counter.
3. **Single-leader simulator safety** (Phase 3): The `simulator_leases` table stores a time-bounded lease (`owner_id`, `lease_until`, `fencing_token`) per `match_id`, protecting against multiple simulator instances generating conflicting balls.
4. **Ordered reconnect replay** (Phase 3): Clients pass `since=seq` to both `GET /api/matches/{id}/balls?since=seq` and `WebSocket /ws?matchId=id&since=seq`. Live broadcasts buffer while backlog rows are queried, deduplicating by `seq` so no events are missed or duplicated.
5. **Non-blocking AI processing** (Phase 4): `POST /api/matches/{id}/ask` persists an `ai_queries` row (`status=pending`) and dispatches work to the asynchronous AI worker. Slow LLM calls or provider errors never block ball persistence or WebSocket broadcasting.
6. **Zero-trust server enforcement** (Phase 1 — **implemented**):
   - Signup always assigns the lowest-privilege `user` role server-side (extra payload fields like `role: "admin"` are rejected or ignored via Pydantic `extra="forbid"`).
   - Passwords are hashed with **Argon2id** (`argon2-cffi`), never plaintext or weak hashes.
   - JWTs are strictly validated for signature, algorithm allowlist, expiration (`exp`), issued-at (`iat`), issuer (`iss`), and audience (`aud`), and the user record is re-fetched from PostgreSQL on every protected request so deleted/deactivated accounts lose access immediately.
   - Role checks (`require_admin`) load the user's role from the database rather than blindly trusting a JWT claim.

---

## 3. Database Schema (Implemented in Phase 1 — Migration `0001_initial_schema`)

All tables live in `backend/app/models/` and are created by `alembic/versions/0001_initial_schema.py`:

| Table | Purpose | Key Constraints / Indexes |
| --- | --- | --- |
| `users` | Accounts, Argon2id hashes, server-enforced `role` (`user` / `admin`), `is_active` | `UNIQUE(email)`, lowercase email check/normalization |
| `matches` | Match metadata, status, `current_seq`, `sim_epoch` (restart counter), teams & score snapshot | PK `id` (string slug, e.g. `demo`), `CHECK(current_seq >= 0)` |
| `balls` | Immutable ball-by-ball delivery log | `UNIQUE(match_id, seq)` (`uq_balls_match_seq`), `CHECK(seq > 0)`, `CHECK(runs >= 0)` |
| `predictions` | User predictions targeting a future delivery `target_seq` | `UNIQUE(match_id, user_id, target_seq)`, FK to `matches` & `users` |
| `chat_messages` | Match room chat messages | Index on `(match_id, created_at)` |
| `ai_queries` | Persisted async Q&A jobs (`pending`, `processing`, `completed`, `failed`) | Index on `(match_id, status, created_at)` |
| `simulator_leases` | Distributed leader lease + fencing token per `match_id` | PK `match_id` (FK to `matches`), `CHECK(fencing_token >= 0)` |

### Design Note on Roles & SQLite/PostgreSQL Portability
- Enum columns use `SQLEnum(..., native_enum=False, create_constraint=True)` so PostgreSQL enforces a `CHECK` constraint (easier to evolve than Postgres `CREATE TYPE` enums) and pytest runs identically against SQLite without diverging DDL.
- UUID primary keys use SQLAlchemy's dialect-agnostic `Uuid(as_uuid=True)` type, which renders as native `UUID` on PostgreSQL and `CHAR(32)` on SQLite.
- `matches.id` is a `String(64)` slug (so `demo` is a first-class primary key, matching the API contract `/api/matches/demo/...`).

---

## 4. Supabase PostgreSQL Operational Notes

- **Migrations:** Run Alembic against Supabase's **direct / session pooler URL (port 5432)** via `MIGRATION_DATABASE_URL`, since PgBouncer transaction pooling (port 6543) does not support transactional DDL reliably.
- **Runtime:** Configure `DATABASE_URL` with TLS (`sslmode=require` for `psycopg`). Connection pooling uses `pool_pre_ping=True` to drop stale idle sockets cleanly.
- **Secrets:** `JWT_SECRET_KEY`, `DATABASE_URL`, `GEMINI_API_KEY`, and `GROQ_API_KEY` stay strictly in server environment variables. Only `VITE_*` public API URLs ever reach the frontend bundle.

---

## 5. Phase 1 Backend Module Boundaries

- `app/core/config.py` — Typed `pydantic-settings` config; fails fast in non-test environments if `JWT_SECRET_KEY` is weak/placeholder.
- `app/core/security.py` — Argon2id hashing/verification (with transparent rehash check helper) and JWT creation/verification with strict claim validation.
- `app/core/dependencies.py` — FastAPI dependencies (`get_db`, `get_current_user`, `require_role`, `require_admin`).
- `app/db/base.py` — `DeclarativeBase` with deterministic constraint naming convention (critical for repeatable Alembic migrations).
- `app/db/session.py` — Lazy SQLAlchemy engine & `SessionLocal` factory with SQLite test compatibility and Postgres `pool_pre_ping`.
- `app/services/auth_service.py` — Pure signup/login domain logic cleanly decoupled from HTTP transport.
- `app/api/routes/` — Thin route handlers (`health.py`, `auth.py`, `admin.py`).
