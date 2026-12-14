"""Private sources and optional monthly admission aggregates."""

from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "progress_signals",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("slug", sa.String(128), nullable=False),
        sa.Column("intake", sa.Integer(), nullable=False),
        sa.Column("month", sa.String(7), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("url", sa.String(500), nullable=False),
        sa.Column("share", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("user_id", "slug", "intake", "kind", "url", name="uq_progress_signal"),
    )
    op.create_index("ix_progress_signals_user_id", "progress_signals", ["user_id"])
    op.create_index(
        "ix_progress_aggregate", "progress_signals", ["intake", "share", "slug", "month", "kind"]
    )


def downgrade():
    op.drop_table("progress_signals")
