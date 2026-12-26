from datetime import datetime
from enum import Enum
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum as SQLEnum,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, utc_now


class PredictionOutcome(str, Enum):
    DOT = "dot"
    SINGLE = "single"
    TWO = "two"
    THREE = "three"
    FOUR = "four"
    SIX = "six"
    WICKET = "wicket"
    EXTRA = "extra"


class Prediction(Base):
    __tablename__ = "predictions"
    __table_args__ = (
        UniqueConstraint("match_id", "user_id", "target_seq"),
        Index("ix_predictions_match_target_seq", "match_id", "target_seq"),
        CheckConstraint("target_seq > 0", name="target_seq_positive"),
        CheckConstraint("points_awarded >= 0", name="points_non_negative"),
        CheckConstraint(
            "predicted_outcome IN ('dot', 'single', 'two', 'three', 'four', 'six', 'wicket', 'extra')",
            name="prediction_outcome",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    match_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("matches.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    target_seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    predicted_outcome: Mapped[PredictionOutcome] = mapped_column(
        SQLEnum(
            PredictionOutcome,
            name="prediction_outcome",
            values_callable=lambda obj: [e.value for e in obj],
            native_enum=False,
            create_constraint=False,
        ),
        nullable=False,
    )
    is_settled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_correct: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    points_awarded: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        nullable=False,
    )
    settled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
