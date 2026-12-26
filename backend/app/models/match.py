from enum import Enum

from sqlalchemy import BigInteger, CheckConstraint, Enum as SQLEnum, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class MatchStatus(str, Enum):
    SCHEDULED = "scheduled"
    LIVE = "live"
    PAUSED = "paused"
    COMPLETED = "completed"


class Match(TimestampMixin, Base):
    __tablename__ = "matches"
    __table_args__ = (
        CheckConstraint("current_seq >= 0", name="current_seq_non_negative"),
        CheckConstraint("sim_epoch >= 0", name="sim_epoch_non_negative"),
        CheckConstraint("total_runs >= 0", name="total_runs_non_negative"),
        CheckConstraint("total_wickets >= 0 AND total_wickets <= 10", name="wickets_range"),
        CheckConstraint("legal_balls >= 0", name="legal_balls_non_negative"),
        CheckConstraint("innings IN (1, 2)", name="innings_valid"),
        CheckConstraint(
            "status IN ('scheduled', 'live', 'paused', 'completed')", name="match_status"
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    format: Mapped[str] = mapped_column(String(32), default="T20", nullable=False)
    venue: Mapped[str | None] = mapped_column(String(160), nullable=True)

    team_a_name: Mapped[str] = mapped_column(String(80), nullable=False)
    team_a_code: Mapped[str] = mapped_column(String(8), nullable=False)
    team_b_name: Mapped[str] = mapped_column(String(80), nullable=False)
    team_b_code: Mapped[str] = mapped_column(String(8), nullable=False)

    status: Mapped[MatchStatus] = mapped_column(
        SQLEnum(
            MatchStatus,
            name="match_status",
            values_callable=lambda obj: [e.value for e in obj],
            native_enum=False,
            create_constraint=False,
        ),
        default=MatchStatus.SCHEDULED,
        nullable=False,
    )

    # Monotonic delivery sequence high-water mark; survives restarts and demo resets.
    current_seq: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    sim_epoch: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    innings: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    total_runs: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_wickets: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    legal_balls: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
