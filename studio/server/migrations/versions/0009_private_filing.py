"""Account-specific application labels and one editable draft per original document."""

from alembic import op
import sqlalchemy as sa

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("applications", sa.Column("school_name", sa.String(160)))
    op.add_column("applications", sa.Column("program_name", sa.String(240)))
    # SQLite accepts a nullable inline reference on ADD COLUMN. Keep revisions intact.
    op.execute("ALTER TABLE essays ADD COLUMN source_document_id INTEGER REFERENCES documents(id)")
    op.create_index(
        "uq_personal_original", "essays", ["user_id", "source_document_id"], unique=True
    )


def downgrade():
    op.drop_index("uq_personal_original", table_name="essays")
    op.drop_column("essays", "source_document_id")
    op.drop_column("applications", "program_name")
    op.drop_column("applications", "school_name")
