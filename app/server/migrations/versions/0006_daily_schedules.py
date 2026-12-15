"""Opt-in Hong Kong daily schedules and their unique execution receipts."""

from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "daily_schedules",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("action", sa.String(40), nullable=False),
        sa.Column("at_time", sa.Time(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("user_id", "action"),
    )
    op.create_index("ix_daily_schedules_user_id", "daily_schedules", ["user_id"])
    op.create_index("ix_daily_schedules_due", "daily_schedules", ["enabled", "at_time"])
    op.create_table(
        "schedule_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "schedule_id",
            sa.Integer(),
            sa.ForeignKey("daily_schedules.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("local_day", sa.Date(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("summary", sa.String(), nullable=False),
        sa.Column("run_id", sa.Integer(), sa.ForeignKey("automation_runs.id", ondelete="SET NULL")),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("schedule_id", "local_day"),
    )


def downgrade():
    op.drop_table("schedule_events")
    op.drop_table("daily_schedules")
