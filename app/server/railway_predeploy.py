"""Railway pre-deploy step. Local development can still use SQLite."""
import os
from urllib.parse import urlsplit

from alembic import command
from alembic.config import Config

from storage import database_url


def check_environment():
    if not database_url().startswith("postgresql+psycopg://"):
        raise SystemExit("Set DATABASE_URL to the PostgreSQL service before deploying.")
    if os.getenv("COOKIE_SECURE", "").lower() not in {"true", "1", "yes"}:
        raise SystemExit("Set COOKIE_SECURE=true for the HTTPS workspace.")
    if len(os.getenv("WORKSPACE_BRIDGE_KEY", "")) < 32:
        raise SystemExit("Set WORKSPACE_BRIDGE_KEY on the API and advisor.")
    proxy_key = os.getenv("AUTH_PROXY_KEY", "")
    if len(proxy_key) < 32 or proxy_key == os.getenv("WORKSPACE_BRIDGE_KEY"):
        raise SystemExit("Set a separate AUTH_PROXY_KEY on the Web and API services.")
    for key in ("ALLOWED_ORIGINS", "ADVISOR_PUBLIC_URL", "ADVISOR_ORIGIN"):
        raw = os.getenv(key, "")
        for value in raw.split(",") if key == "ALLOWED_ORIGINS" else [raw]:
            url = urlsplit(value.strip())
            private = (url.hostname or "").endswith(".railway.internal")
            allowed_scheme = "http" if private and key == "ADVISOR_ORIGIN" else "https"
            if (not url.hostname or url.scheme != allowed_scheme or "@" in url.netloc
                    or url.path not in ("", "/") or url.query or url.fragment
                    or "," in url.netloc or (private and key != "ADVISOR_ORIGIN")):
                raise SystemExit(f"Check the origin in {key}.")


if __name__ == "__main__":
    check_environment()
    command.upgrade(Config("alembic.ini"), "head")
