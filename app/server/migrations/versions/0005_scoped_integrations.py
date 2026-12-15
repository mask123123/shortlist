"""Limited API grants for the local Shortlist MCP adapter."""

from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "integration_grants",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("token_hash", sa.String(64), unique=True, nullable=False),
        sa.Column("favorite_write", sa.Boolean, nullable=False),
        sa.Column("task_write", sa.Boolean, nullable=False),
        sa.Column("created_at", sa.DateTime, nullable=False),
        sa.Column("expires_at", sa.DateTime, nullable=False),
        sa.Column("revoked_at", sa.DateTime),
    )
    op.create_index("ix_integration_grants_user_id", "integration_grants", ["user_id"])
    op.create_table(
        "integration_audit",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "grant_id",
            sa.Integer,
            sa.ForeignKey("integration_grants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("result", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime, nullable=False),
    )
    op.create_index("ix_integration_audit_grant_id", "integration_audit", ["grant_id"])


def downgrade():
    op.drop_table("integration_audit")
    op.drop_table("integration_grants")
