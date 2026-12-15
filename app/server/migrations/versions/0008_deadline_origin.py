"""Distinguish dates taken from the catalog from dates chosen by an applicant."""

from alembic import op
import sqlalchemy as sa

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade():
    # Existing values could have been entered by hand. Never infer provenance from equal dates.
    op.add_column("applications", sa.Column("deadline_origin", sa.String(16), nullable=True))


def downgrade():
    op.drop_column("applications", "deadline_origin")
