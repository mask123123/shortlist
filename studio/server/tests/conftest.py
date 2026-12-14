"""Optional integration target. Always uses its own new, ephemeral Postgres instance."""

from pathlib import Path
import os
import secrets
import subprocess
import time

from alembic import command
from alembic.config import Config
import pytest


def pytest_addoption(parser):
    parser.addoption(
        "--postgres", action="store_true", help="Test against a new temporary PostgreSQL 17.6 container"
    )


def docker(*arguments, **options):
    return subprocess.check_output(["docker", *arguments], text=True, **options).strip()


@pytest.fixture(scope="session")
def postgres_url(request):
    if not request.config.getoption("--postgres"):
        yield None
        return
    import psycopg

    password = secrets.token_hex(24)
    container = docker(
        "run",
        "--rm",
        "-d",
        "-e",
        "POSTGRES_PASSWORD",
        "-p",
        "127.0.0.1::5432",
        "postgres:17.6-alpine",
        env={**os.environ, "POSTGRES_PASSWORD": password},
    )
    try:
        port = docker("port", container, "5432/tcp").split(":")[-1]
        prefix = f"postgresql://postgres:{password}@127.0.0.1:{port}/"
        for _ in range(100):
            try:
                with psycopg.connect(prefix + "postgres", connect_timeout=2) as connection:
                    version = connection.execute("SHOW server_version").fetchone()[0]
                    assert version.startswith("17.6")
                break
            except psycopg.OperationalError:
                time.sleep(0.25)
        else:
            pytest.fail("Temporary PostgreSQL did not become ready")
        yield prefix
    finally:
        docker("rm", "-f", container)


@pytest.fixture
def database(postgres_url, monkeypatch):
    if not postgres_url:
        yield "sqlite://"
        return
    import psycopg
    from psycopg import sql

    name = "test_" + secrets.token_hex(6)
    with psycopg.connect(postgres_url + "postgres", autocommit=True) as db:
        db.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    url = postgres_url + name
    monkeypatch.setenv("DATABASE_URL", url)
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(cfg, "head")
    command.check(cfg)
    yield url.replace("postgresql://", "postgresql+psycopg://")
    command.downgrade(cfg, "base")
