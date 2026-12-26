from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, utc_now


class Ball(Base):
    __tablename__ = "balls"
    __table_args__ = (
        UniqueConstraint("match_id", "seq"),
        Index("ix_balls_match_id_seq", "match_id", "seq"),
        CheckConstraint("seq > 0", name="seq_positive"),
        CheckConstraint("runs_batter >= 0", name="runs_batter_non_negative"),
        CheckConstraint("runs_extras >= 0", name="runs_extras_non_negative"),
        CheckConstraint("total_runs >= 0", name="total_runs_non_negative"),
        CheckConstraint("innings IN (1, 2)", name="innings_valid"),
        CheckConstraint("over_number >= 0", name="over_number_non_negative"),
        CheckConstraint("ball_in_over >= 0", name="ball_in_over_non_negative"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    match_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("matches.id", ondelete="CASCADE"),
        nullable=False,
    )
    seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sim_epoch: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    innings: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    over_number: Mapped[int] = mapped_column(Integer, nullable=False)
    ball_in_over: Mapped[int] = mapped_column(Integer, nullable=False)

    batter_name: Mapped[str] = mapped_column(String(80), nullable=False)
    bowler_name: Mapped[str] = mapped_column(String(80), nullable=False)

    runs_batter: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    runs_extras: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_runs: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    extra_type: Mapped[str | None] = mapped_column(String(16), nullable=True)

    is_wicket: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    wicket_type: Mapped[str | None] = mapped_column(String(32), nullable=True)

    event_type: Mapped[str] = mapped_column(String(32), default="ball", nullable=False)
    commentary: Mapped[str] = mapped_column(Text, nullable=False)

    # Snapshot of scoreboard immediately after this delivery for exact replay.
    scoreboard_runs: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    scoreboard_wickets: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    scoreboard_legal_balls: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        nullable=False,
    )
