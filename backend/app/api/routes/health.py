import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.dependencies import get_app_settings, get_db
from app.schemas.health import DependencyCheck, HealthResponse

logger = logging.getLogger(__name__)
router = APIRouter(tags=["health"])


def _check_database(db: Session) -> DependencyCheck:
    try:
        db.execute(text("SELECT 1"))
        return DependencyCheck(status="ok")
    except Exception:
        logger.exception("Database health check failed")
        return DependencyCheck(status="error", detail="Database unavailable")


def _check_redis(settings: Settings) -> DependencyCheck:
    if not settings.redis_enabled:
        return DependencyCheck(status="disabled", detail="Redis disabled by configuration")

    try:
        import redis  # Lazy import so Phase 1 works before Redis is deployed

        client = redis.from_url(settings.redis_url, socket_connect_timeout=1.5, socket_timeout=1.5)
        try:
            client.ping()
        finally:
            client.close()
        return DependencyCheck(status="ok")
    except Exception:
        logger.exception("Redis health check failed")
        return DependencyCheck(status="error", detail="Redis unavailable")


@router.get("/health", response_model=HealthResponse)
def health_check(
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> HealthResponse:
    """Verify real database connectivity and optional Redis connectivity."""
    db_status = _check_database(db)
    redis_status = _check_redis(settings)

    healthy = db_status.status == "ok" and redis_status.status in {"ok", "disabled"}
    if not healthy:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return HealthResponse(
        status="ok" if healthy else "degraded",
        service=settings.app_name,
        environment=settings.app_env,
        database=db_status,
        redis=redis_status,
    )
