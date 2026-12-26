from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve repository root `.env` regardless of working directory.
REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ENV_FILE = REPO_ROOT / ".env"

ALLOWED_JWT_ALGORITHMS = {"HS256", "HS384", "HS512"}


def normalize_database_url(url: str) -> str:
    """Normalize legacy Postgres schemes to SQLAlchemy's psycopg v3 driver."""
    trimmed = url.strip()
    if trimmed.startswith("postgres://"):
        return "postgresql+psycopg://" + trimmed[len("postgres://") :]
    if trimmed.startswith("postgresql://"):
        return "postgresql+psycopg://" + trimmed[len("postgresql://") :]
    return trimmed


class Settings(BaseSettings):
    """Typed application settings loaded from environment variables / `.env`."""

    model_config = SettingsConfigDict(
        env_file=str(DEFAULT_ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Application
    app_name: str = "Krikbuzz Live"
    app_env: Literal["development", "test", "staging", "production"] = "development"
    debug: bool = False
    api_prefix: str = "/api"
    log_level: str = "INFO"

    # Server
    host: str = "0.0.0.0"
    port: int = 8000

    # CORS (stored as raw CSV string to keep pydantic-settings env parsing simple)
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Database
    database_url: str = Field(..., min_length=1)
    migration_database_url: str | None = None

    # Authentication & JWT
    jwt_secret_key: SecretStr = Field(..., min_length=1)
    jwt_algorithm: str = "HS256"
    jwt_access_token_expire_minutes: int = Field(default=60, ge=5, le=1440)
    jwt_issuer: str = "krikbuzz-live"
    jwt_audience: str = "krikbuzz-live-api"

    # Argon2id parameters
    argon2_time_cost: int = Field(default=2, ge=1, le=10)
    argon2_memory_cost: int = Field(default=65536, ge=8192, le=524288)
    argon2_parallelism: int = Field(default=2, ge=1, le=8)

    # Redis (Phase 3)
    redis_url: str = "redis://localhost:6379/0"
    redis_enabled: bool = False

    # Simulator (Phase 3)
    simulator_match_id: str = "demo"
    simulator_ball_interval_seconds: float = Field(default=2.5, gt=0.1, le=60.0)
    simulator_lease_seconds: int = Field(default=10, ge=3, le=120)

    # AI Provider (Phase 4)
    ai_provider: Literal["gemini", "groq"] = "gemini"
    gemini_api_key: SecretStr | None = None
    gemini_model: str = "gemini-2.0-flash"
    groq_api_key: SecretStr | None = None
    groq_model: str = "llama-3.3-70b-versatile"
    ai_request_timeout_seconds: int = Field(default=15, ge=2, le=60)

    @field_validator("database_url", "migration_database_url", mode="before")
    @classmethod
    def _normalize_db_urls(cls, value: str | None) -> str | None:
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        return normalize_database_url(value)

    @field_validator("jwt_algorithm")
    @classmethod
    def _validate_jwt_algorithm(cls, value: str) -> str:
        algo = value.upper().strip()
        if algo not in ALLOWED_JWT_ALGORITHMS:
            raise ValueError(
                f"Unsupported JWT_ALGORITHM '{value}'. Allowed: {sorted(ALLOWED_JWT_ALGORITHMS)}"
            )
        return algo

    @model_validator(mode="after")
    def _validate_security_invariants(self) -> "Settings":
        secret = self.jwt_secret_key.get_secret_value().strip()
        if len(secret) < 32 or secret.upper().startswith("CHANGE_ME"):
            raise ValueError(
                "JWT_SECRET_KEY must be at least 32 characters and must not use a CHANGE_ME placeholder."
            )

        if self.app_env == "production":
            if self.debug:
                raise ValueError("DEBUG must be false in production.")
            if "*" in self.cors_origin_list:
                raise ValueError("Wildcard CORS_ORIGINS ('*') is forbidden in production.")
            if self.database_url.startswith("sqlite"):
                raise ValueError("SQLite is not permitted as DATABASE_URL in production.")

        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def effective_migration_url(self) -> str:
        return self.migration_database_url or self.database_url

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance loaded from environment."""
    return Settings()
