from datetime import UTC, datetime, timedelta

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.base import Base
from app.db.session import build_engine
from app.models import (
    Ball,
    Match,
    MatchStatus,
    Prediction,
    PredictionOutcome,
    SimulatorLease,
    User,
    UserRole,
)
from tests.conftest import make_alembic_config

EXPECTED_TABLES = {
    "users",
    "matches",
    "balls",
    "predictions",
    "chat_messages",
    "ai_queries",
    "simulator_leases",
}


def test_alembic_upgrade_downgrade_and_zero_model_drift(db_url: str) -> None:
    cfg = make_alembic_config(db_url)
    command.upgrade(cfg, "head")

    engine = build_engine(db_url)
    try:
        tables = set(inspect(engine).get_table_names())
        assert EXPECTED_TABLES.issubset(tables)

        with engine.connect() as conn:
            mc = MigrationContext.configure(
                conn,
                opts={"compare_type": True, "compare_server_default": False},
            )
            diffs = compare_metadata(mc, Base.metadata)
            assert diffs == [], f"Schema drift detected: {diffs}"
    finally:
        engine.dispose()

    command.downgrade(cfg, "base")
    engine = build_engine(db_url)
    try:
        remaining = set(inspect(engine).get_table_names()) - {"alembic_version"}
        assert remaining == set()
    finally:
        engine.dispose()

    command.upgrade(cfg, "head")


def test_ball_unique_match_seq_and_fk_cascade(db_session: Session) -> None:
    match = Match(
        id="demo",
        title="India vs Australia",
        team_a_name="India",
        team_a_code="IND",
        team_b_name="Australia",
        team_b_code="AUS",
        status=MatchStatus.LIVE,
    )
    db_session.add(match)
    db_session.commit()

    b1 = Ball(
        match_id="demo",
        seq=1,
        over_number=0,
        ball_in_over=1,
        batter_name="R. Sharma",
        bowler_name="M. Starc",
        runs_batter=4,
        total_runs=4,
        commentary="Crisp cover drive for four.",
        scoreboard_runs=4,
        scoreboard_wickets=0,
        scoreboard_legal_balls=1,
    )
    b1_dup = Ball(
        match_id="demo",
        seq=1,
        over_number=0,
        ball_in_over=1,
        batter_name="R. Sharma",
        bowler_name="M. Starc",
        runs_batter=0,
        total_runs=0,
        commentary="Duplicate sequence should fail.",
        scoreboard_runs=4,
        scoreboard_wickets=0,
        scoreboard_legal_balls=1,
    )
    db_session.add(b1)
    db_session.commit()

    db_session.add(b1_dup)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    lease = SimulatorLease(
        match_id="demo",
        owner_id="sim-node-1",
        fencing_token=1,
        lease_until=datetime.now(UTC) + timedelta(seconds=10),
    )
    db_session.add(lease)
    db_session.commit()

    db_session.delete(match)
    db_session.commit()

    assert db_session.query(Ball).filter_by(match_id="demo").count() == 0
    assert db_session.query(SimulatorLease).filter_by(match_id="demo").count() == 0


def test_user_and_prediction_constraints(db_session: Session, user_factory) -> None:
    with pytest.raises(IntegrityError):
        db_session.execute(
            text(
                "INSERT INTO users (id, email, display_name, password_hash, role, is_active, created_at, updated_at) "
                "VALUES ('11111111111111111111111111111111', 'UPPER@EXAMPLE.COM', 'Bad', 'hash', 'user', 1, "
                "'2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
            )
        )
        db_session.commit()
    db_session.rollback()

    user: User = user_factory(email="predictor@example.com", role=UserRole.USER)
    match = Match(
        id="m1",
        title="IND vs ENG",
        team_a_name="India",
        team_a_code="IND",
        team_b_name="England",
        team_b_code="ENG",
    )
    db_session.add(match)
    db_session.commit()

    p1 = Prediction(
        match_id="m1",
        user_id=user.id,
        target_seq=5,
        predicted_outcome=PredictionOutcome.FOUR,
    )
    p2 = Prediction(
        match_id="m1",
        user_id=user.id,
        target_seq=5,
        predicted_outcome=PredictionOutcome.SIX,
    )
    db_session.add(p1)
    db_session.commit()

    db_session.add(p2)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()
