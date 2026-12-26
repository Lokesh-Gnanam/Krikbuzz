from collections.abc import Generator

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import Settings


def build_engine(database_url: str, *, echo: bool = False) -> Engine:
    """Create a SQLAlchemy 2.0 engine with appropriate pooling for Postgres or SQLite."""
    if database_url.startswith("sqlite"):
        connect_args: dict[str, object] = {"check_same_thread": False}
        engine_kwargs: dict[str, object] = {"connect_args": connect_args}
        if database_url in {"sqlite://", "sqlite:///:memory:"}:
            engine_kwargs["poolclass"] = StaticPool

        engine = create_engine(database_url, echo=echo, **engine_kwargs)

        # SQLite disables FK constraints by default; enforce them to mirror PostgreSQL.
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection: object, _connection_record: object) -> None:
            cursor = dbapi_connection.cursor()  # type: ignore[attr-defined]
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        return engine

    # PostgreSQL (Supabase / local): enable pool_pre_ping to drop stale connections cleanly.
    return create_engine(
        database_url,
        echo=echo,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=10,
        pool_recycle=1800,
    )


def create_session_factory(settings: Settings) -> tuple[Engine, sessionmaker[Session]]:
    """Build the engine and SessionLocal factory from Settings."""
    engine = build_engine(settings.database_url, echo=settings.debug)
    session_factory = sessionmaker(
        bind=engine,
        autocommit=False,
        autoflush=False,
        expire_on_commit=False,
    )
    return engine, session_factory


def get_db_session(session_factory: sessionmaker[Session]) -> Generator[Session, None, None]:
    """Yield a scoped database session and ensure it closes cleanly."""
    db = session_factory()
    try:
        yield db
    finally:
        db.close()
