# AI Usage Disclosure

This document transparently tracks how AI assistance is used across **Krikbuzz Live** phases, alongside what was reviewed, verified, and tested directly.

## Phase 1 — Repository Setup, Schema, Auth & RBAC

- **Assistant used:** Antigravity (AI coding assistant).
- **How it was used:**
  - Drafted repository scaffolding, `.env.example`, `.gitignore`, `README.md`, and `ARCHITECTURE.md`.
  - Generated initial SQLAlchemy 2.0 ORM models, Alembic migration (`0001_initial_schema`), Argon2id/JWT security module, FastAPI auth/health/admin routes, and pytest suite.
- **Engineering safeguards & verification:**
  - Security-critical paths (password hashing, JWT claim validation, privilege-escalation prevention on signup, DB-backed RBAC check, deactivation revocation) were explicitly verified with automated unit & API tests via `pytest`.
  - No mock API responses or hard-coded secrets were introduced; placeholder values exist solely inside `.env.example`.
  - Unimplemented phases (simulator, WebSocket replay, Redis pub/sub, AI worker, React UI, k6 tests) are explicitly marked as planned in `README.md`.
