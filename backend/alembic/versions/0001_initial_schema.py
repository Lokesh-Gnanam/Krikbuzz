"""Initial schema for Krikbuzz Live.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-26
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0001_initial_schema"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("display_name", sa.String(length=80), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column(
            "role",
            sa.Enum("user", "admin", name="user_role", native_enum=False, create_constraint=True),
            nullable=False,
        ),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("email = lower(email)", name=op.f("ck_users_email_lowercase")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_users")),
    )
    op.create_index(op.f("ix_users_email"), "users", ["email"], unique=True)

    op.create_table(
        "matches",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("format", sa.String(length=32), nullable=False),
        sa.Column("venue", sa.String(length=160), nullable=True),
        sa.Column("team_a_name", sa.String(length=80), nullable=False),
        sa.Column("team_a_code", sa.String(length=8), nullable=False),
        sa.Column("team_b_name", sa.String(length=80), nullable=False),
        sa.Column("team_b_code", sa.String(length=8), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "scheduled",
                "live",
                "paused",
                "completed",
                name="match_status",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("current_seq", sa.BigInteger(), nullable=False),
        sa.Column("sim_epoch", sa.Integer(), nullable=False),
        sa.Column("innings", sa.Integer(), nullable=False),
        sa.Column("total_runs", sa.Integer(), nullable=False),
        sa.Column("total_wickets", sa.Integer(), nullable=False),
        sa.Column("legal_balls", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("current_seq >= 0", name=op.f("ck_matches_current_seq_non_negative")),
        sa.CheckConstraint("sim_epoch >= 0", name=op.f("ck_matches_sim_epoch_non_negative")),
        sa.CheckConstraint("total_runs >= 0", name=op.f("ck_matches_total_runs_non_negative")),
        sa.CheckConstraint(
            "total_wickets >= 0 AND total_wickets <= 10", name=op.f("ck_matches_wickets_range")
        ),
        sa.CheckConstraint("legal_balls >= 0", name=op.f("ck_matches_legal_balls_non_negative")),
        sa.CheckConstraint("innings IN (1, 2)", name=op.f("ck_matches_innings_valid")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_matches")),
    )

    op.create_table(
        "balls",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("match_id", sa.String(length=64), nullable=False),
        sa.Column("seq", sa.BigInteger(), nullable=False),
        sa.Column("sim_epoch", sa.Integer(), nullable=False),
        sa.Column("innings", sa.Integer(), nullable=False),
        sa.Column("over_number", sa.Integer(), nullable=False),
        sa.Column("ball_in_over", sa.Integer(), nullable=False),
        sa.Column("batter_name", sa.String(length=80), nullable=False),
        sa.Column("bowler_name", sa.String(length=80), nullable=False),
        sa.Column("runs_batter", sa.Integer(), nullable=False),
        sa.Column("runs_extras", sa.Integer(), nullable=False),
        sa.Column("total_runs", sa.Integer(), nullable=False),
        sa.Column("extra_type", sa.String(length=16), nullable=True),
        sa.Column("is_wicket", sa.Boolean(), nullable=False),
        sa.Column("wicket_type", sa.String(length=32), nullable=True),
        sa.Column("event_type", sa.String(length=32), nullable=False),
        sa.Column("commentary", sa.Text(), nullable=False),
        sa.Column("scoreboard_runs", sa.Integer(), nullable=False),
        sa.Column("scoreboard_wickets", sa.Integer(), nullable=False),
        sa.Column("scoreboard_legal_balls", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("seq > 0", name=op.f("ck_balls_seq_positive")),
        sa.CheckConstraint("runs_batter >= 0", name=op.f("ck_balls_runs_batter_non_negative")),
        sa.CheckConstraint("runs_extras >= 0", name=op.f("ck_balls_runs_extras_non_negative")),
        sa.CheckConstraint("total_runs >= 0", name=op.f("ck_balls_total_runs_non_negative")),
        sa.CheckConstraint("innings IN (1, 2)", name=op.f("ck_balls_innings_valid")),
        sa.CheckConstraint("over_number >= 0", name=op.f("ck_balls_over_number_non_negative")),
        sa.CheckConstraint("ball_in_over >= 0", name=op.f("ck_balls_ball_in_over_non_negative")),
        sa.ForeignKeyConstraint(
            ["match_id"], ["matches.id"], name=op.f("fk_balls_match_id_matches"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_balls")),
        sa.UniqueConstraint("match_id", "seq", name=op.f("uq_balls_match_id_seq")),
    )
    op.create_index("ix_balls_match_id_seq", "balls", ["match_id", "seq"], unique=False)

    op.create_table(
        "predictions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("match_id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("target_seq", sa.BigInteger(), nullable=False),
        sa.Column(
            "predicted_outcome",
            sa.Enum(
                "dot",
                "single",
                "two",
                "three",
                "four",
                "six",
                "wicket",
                "extra",
                name="prediction_outcome",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("is_settled", sa.Boolean(), nullable=False),
        sa.Column("is_correct", sa.Boolean(), nullable=True),
        sa.Column("points_awarded", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("settled_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("target_seq > 0", name=op.f("ck_predictions_target_seq_positive")),
        sa.CheckConstraint("points_awarded >= 0", name=op.f("ck_predictions_points_non_negative")),
        sa.ForeignKeyConstraint(
            ["match_id"],
            ["matches.id"],
            name=op.f("fk_predictions_match_id_matches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_predictions_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_predictions")),
        sa.UniqueConstraint(
            "match_id", "user_id", "target_seq", name=op.f("uq_predictions_match_id_user_id_target_seq")
        ),
    )
    op.create_index("ix_predictions_match_target_seq", "predictions", ["match_id", "target_seq"], unique=False)

    op.create_table(
        "chat_messages",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("match_id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["match_id"],
            ["matches.id"],
            name=op.f("fk_chat_messages_match_id_matches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_chat_messages_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_chat_messages")),
    )
    op.create_index(
        "ix_chat_messages_match_id_created_at", "chat_messages", ["match_id", "created_at"], unique=False
    )

    op.create_table(
        "ai_queries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("match_id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("answer", sa.Text(), nullable=True),
        sa.Column("provider", sa.String(length=32), nullable=True),
        sa.Column("model", sa.String(length=64), nullable=True),
        sa.Column(
            "status",
            sa.Enum(
                "pending",
                "processing",
                "completed",
                "failed",
                name="ai_query_status",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("context_seq", sa.BigInteger(), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "latency_ms IS NULL OR latency_ms >= 0", name=op.f("ck_ai_queries_latency_non_negative")
        ),
        sa.ForeignKeyConstraint(
            ["match_id"],
            ["matches.id"],
            name=op.f("fk_ai_queries_match_id_matches"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_ai_queries_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_ai_queries")),
    )
    op.create_index(
        "ix_ai_queries_match_status_created_at",
        "ai_queries",
        ["match_id", "status", "created_at"],
        unique=False,
    )

    op.create_table(
        "simulator_leases",
        sa.Column("match_id", sa.String(length=64), nullable=False),
        sa.Column("owner_id", sa.String(length=128), nullable=False),
        sa.Column("fencing_token", sa.BigInteger(), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "fencing_token >= 0", name=op.f("ck_simulator_leases_fencing_token_non_negative")
        ),
        sa.ForeignKeyConstraint(
            ["match_id"],
            ["matches.id"],
            name=op.f("fk_simulator_leases_match_id_matches"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("match_id", name=op.f("pk_simulator_leases")),
    )


def downgrade() -> None:
    op.drop_table("simulator_leases")
    op.drop_index("ix_ai_queries_match_status_created_at", table_name="ai_queries")
    op.drop_table("ai_queries")
    op.drop_index("ix_chat_messages_match_id_created_at", table_name="chat_messages")
    op.drop_table("chat_messages")
    op.drop_index("ix_predictions_match_target_seq", table_name="predictions")
    op.drop_table("predictions")
    op.drop_index("ix_balls_match_id_seq", table_name="balls")
    op.drop_table("balls")
    op.drop_table("matches")
    op.drop_index(op.f("ix_users_email"), table_name="users")
    op.drop_table("users")
