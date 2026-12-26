"""SQLAlchemy ORM models for Krikbuzz Live.

Importing this package registers every table with `Base.metadata` for Alembic.
"""

from app.models.ai_query import AIQuery, AIQueryStatus
from app.models.ball import Ball
from app.models.chat import ChatMessage
from app.models.match import Match, MatchStatus
from app.models.prediction import Prediction, PredictionOutcome
from app.models.simulator_lease import SimulatorLease
from app.models.user import User, UserRole

__all__ = [
    "AIQuery",
    "AIQueryStatus",
    "Ball",
    "ChatMessage",
    "Match",
    "MatchStatus",
    "Prediction",
    "PredictionOutcome",
    "SimulatorLease",
    "User",
    "UserRole",
]
