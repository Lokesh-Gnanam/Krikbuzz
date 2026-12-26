import os
from collections.abc import Callable, Generator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

BACKEND_DIR = Path(__file__).resolve().parents[1]
TEST_JWT_SECRET = "test-only-super-secret-signing-key-at-least-48-chars-long"

# Ensure importing `app.main` works cleanly in isolated test environments.
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("JWT_SECRET_KEY", TEST_JWT_SECRET)
os.environ.setdefault("REDIS_ENABLED", "false")

from app.core.config import Settings  # noqa: E402
from app.core.security import create_access_token, hash_password  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models.user import User, UserRole  # noqa: E402


def make_alembic_config(database_url: str) -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", database_url)
    return cfg


@pytest.fixture()
def db_url(tmp_path: Path) -> str:
    db_file = tmp_path / "test_krikbuzz.db"
    return f"sqlite:///{db_file.as_posix()}"


@pytest.fixture()
def migrated_db_url(db_url: str) -> str:
    cfg = make_alembic_config(db_url)
    command.upgrade(cfg, "head")
    return db_url


@pytest.fixture()
def test_settings(migrated_db_url: str) -> Settings:
    return Settings(
        _env_file=None,
        app_env="test",
        database_url=migrated_db_url,
        jwt_secret_key=TEST_JWT_SECRET,
        jwt_algorithm="HS256",
        jwt_access_token_expire_minutes=30,
        argon2_time_cost=1,
        argon2_memory_cost=8192,
        argon2_parallelism=1,
        redis_enabled=False,
    )


@pytest.fixture()
def app(test_settings: Settings):
    application = create_app(test_settings)
    yield application
    application.state.engine.dispose()


@pytest.fixture()
def client(app) -> Generator[TestClient, None, None]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def db_session(app) -> Generator[Session, None, None]:
    session = app.state.session_factory()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def user_factory(db_session: Session, test_settings: Settings) -> Callable[..., User]:
    def _create_user(
        *,
        email: str = "player@example.com",
        display_name: str = "Test Player",
        password: str = "Cricket123",
        role: UserRole = UserRole.USER,
        is_active: bool = True,
    ) -> User:
        user = User(
            email=email.strip().lower(),
            display_name=display_name,
            password_hash=hash_password(password, test_settings),
            role=role,
            is_active=is_active,
        )
        db_session.add(user)
        db_session.commit()
        db_session.refresh(user)
        return user

    return _create_user


@pytest.fixture()
def make_auth_headers(test_settings: Settings) -> Callable[..., dict[str, str]]:
    def _make_headers(user: User, *, role_claim: str | None = None) -> dict[str, str]:
        token, _ = create_access_token(
            user_id=user.id,
            role=role_claim if role_claim is not None else user.role.value,
            settings=test_settings,
        )
        return {"Authorization": f"Bearer {token}"}

    return _make_headers
