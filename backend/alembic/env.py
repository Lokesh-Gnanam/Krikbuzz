import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from app.core.config import normalize_database_url
from app.db.base import Base
from app import models  # noqa: F401 — ensure every model is registered on Base.metadata

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def get_migration_url() -> str:
    """Resolve migration URL without forcing full JWT settings validation."""
    explicit_url = config.get_main_option("sqlalchemy.url")
    if explicit_url:
        return normalize_database_url(explicit_url)

    env_url = os.getenv("MIGRATION_DATABASE_URL") or os.getenv("DATABASE_URL")
    if not env_url:
        # Load `.env` lazily so local `alembic upgrade head` works seamlessly.
        from dotenv import load_dotenv
        from app.core.config import DEFAULT_ENV_FILE

        load_dotenv(DEFAULT_ENV_FILE)
        env_url = os.getenv("MIGRATION_DATABASE_URL") or os.getenv("DATABASE_URL")

    if not env_url:
        raise RuntimeError(
            "MIGRATION_DATABASE_URL or DATABASE_URL must be set before running Alembic migrations."
        )
    return normalize_database_url(env_url)


def run_migrations_offline() -> None:
    url = get_migration_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    url = get_migration_url()
    configuration = config.get_section(config.config_ini_section, {})
    configuration["sqlalchemy.url"] = url

    connectable = engine_from_config(
        configuration,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    with connectable.connect() as connection:
        is_sqlite = connection.dialect.name == "sqlite"
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            compare_type=True,
            render_as_batch=is_sqlite,
        )

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
