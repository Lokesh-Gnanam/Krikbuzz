from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.dependencies import get_app_settings, get_db, require_admin
from app.models import AIQuery, Ball, ChatMessage, Match, Prediction, SimulatorLease, User

router = APIRouter(prefix="/admin", tags=["admin"])


class TableCounts(BaseModel):
    users: int
    matches: int
    balls: int
    predictions: int
    chat_messages: int
    ai_queries: int
    simulator_leases: int


class AdminDiagnosticsResponse(BaseModel):
    environment: str
    redis_enabled: bool
    ai_provider: str
    requested_by: str
    counts: TableCounts


@router.get("/diagnostics", response_model=AdminDiagnosticsResponse)
def get_admin_diagnostics(
    admin_user: Annotated[User, Depends(require_admin)],
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> AdminDiagnosticsResponse:
    """Admin-only operational summary returning live table counts and non-secret flags."""

    def _count(model: type[object]) -> int:
        return int(db.scalar(select(func.count()).select_from(model)) or 0)

    return AdminDiagnosticsResponse(
        environment=settings.app_env,
        redis_enabled=settings.redis_enabled,
        ai_provider=settings.ai_provider,
        requested_by=admin_user.email,
        counts=TableCounts(
            users=_count(User),
            matches=_count(Match),
            balls=_count(Ball),
            predictions=_count(Prediction),
            chat_messages=_count(ChatMessage),
            ai_queries=_count(AIQuery),
            simulator_leases=_count(SimulatorLease),
        ),
    )
