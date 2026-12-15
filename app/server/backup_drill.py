"""Disposable database recovery rehearsal. No existing URL, file or volume is accepted."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import signal
import sqlite3
import subprocess
import tempfile
import time

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, text, update

from storage import Base, IntegrationGrant, Login, database_engine, now

HERE = Path(__file__).resolve().parent
URL = "http://testserver/api/v1/"


def require(ok, step):
    if not ok:
        raise RuntimeError(step)


def migrate(url):
    engine = database_engine(url)
    cfg = Config(str(HERE / "alembic.ini"))
    try:
        with engine.begin() as connection:
            cfg.attributes["connection"] = connection
            command.upgrade(cfg, "head")
    finally:
        engine.dispose()


def synthetic_workspace(url):
    from main import create_app
    from catalog import list_programs

    key = secrets.token_urlsafe(20)
    identity = {"email": "restore-test@example.com", "password": secrets.token_urlsafe(20)}
    app = create_app(url)
    app.state.invite_code = key
    app.state.secure_cookie = False
    with TestClient(app, base_url=URL) as c:

        def post(path, **data):
            return c.post(path, json=data).raise_for_status().json()

        post("auth/register", **identity, invite_code=key, name="Synthetic")
        c.put("profile", json={"gpa": 3.4, "gpa_scale": 4, "onboarded": True}).raise_for_status()
        slug = list_programs()[0]["slug"]
        c.put(f"favorites/{slug}").raise_for_status()
        aid = post("applications", slug=slug)["id"]
        post("tasks", application_id=aid, title="校对材料")
        doc = post("documents", type="PS", name="Sample")
        post("documents", type="PS", name="Sample", document_id=doc["id"])
        c.put(f"applications/{aid}/documents/{doc['id']}").raise_for_status()
        essay = post("essays", application_id=aid, title="Sample", content="# Version 1")
        c.patch(
            f"essays/{essay['id']}", json={"version": 1, "content": "# Version 2"}
        ).raise_for_status()
        post("recommenders", application_id=aid, name="Sample")
        post("offers", application_id=aid, deposit="100.25", currency="HKD")
        post("memories", title="Example", content="Simulated record")
        # Exercise both the action history and the account's opt-in settings.
        for enabled in (True, False):
            c.put(
                "automations/schedules/briefing", json={"enabled": enabled, "time": "00:00"}
            ).raise_for_status()
        post("community", slug=slug, intake=2027, month="2026-10", kind="submitted", share=False)
        c.post(
            "inbox/import",
            headers={"content-type": "message/rfc822"},
            content=b"From: test@example.com\r\nSubject: Interview\r\n\r\nSample",
        ).raise_for_status()
        post("coaching/skills/evidence", action="unlock")
        post("coaching/skills/evidence", action="install", assistant="writer")
        post("coaching/run", skill_id="evidence", assistant="writer", trial=True)
        c.patch("coaching/settings", json={"provider": "rules"}).raise_for_status()
        grant = post("integrations")["token"]
        return identity, c.cookies["shortlist_session"], grant, essay["id"]


def snapshot(url):
    engine = database_engine(url)
    try:
        with engine.connect() as conn:
            if engine.dialect.name == "sqlite":
                require(conn.scalar(text("PRAGMA integrity_check")) == "ok", "SQLite integrity")
                require(not conn.execute(text("PRAGMA foreign_key_check")).all(), "SQLite foreign keys")
            revision = conn.scalar(text("SELECT version_num FROM alembic_version"))
            records = {
                table.name: [
                    dict(r)
                    for r in conn.execute(select(table).order_by(*table.primary_key.columns)).mappings()
                ]
                for table in Base.metadata.sorted_tables
            }
            return revision, records
    finally:
        engine.dispose()


def invalidate_restored_credentials(url):
    engine = database_engine(url)
    try:
        with engine.begin() as conn:
            conn.execute(delete(Login))
            conn.execute(
                update(IntegrationGrant)
                .where(IntegrationGrant.revoked_at.is_(None))
                .values(revoked_at=now())
            )
    finally:
        engine.dispose()


def verify_login(url, identity, cookie, token, essay_id):
    from main import create_app

    app = create_app(url)
    app.state.secure_cookie = False
    with TestClient(app, base_url=URL) as c:
        old = c.get("auth/me", headers={"cookie": "shortlist_session=" + cookie})
        require(old.status_code == 401, "Old login revocation")
        old_grant = c.post(
            "integrations/mcp/call",
            headers={"authorization": "Bearer " + token},
            json={"action": "summary"},
        )
        require(old_grant.status_code in (401, 403), "Old grant revocation")
        c.post("auth/login", json=identity).raise_for_status()
        app_record = c.get("applications").raise_for_status().json()[0]
        require(app_record["documents"][0]["version"] == 1, "Pinned file version")
        require(app_record["tasks"][0]["title"] == "校对材料", "Task title")
        versions = c.get(f"essays/{essay_id}/versions").raise_for_status().json()
        require([v["version"] for v in versions] == [2, 1], "Essay history")
        require(c.get("coaching").json()["balance"] == 80, "Credit ledger")
        plan = c.get("automations/schedules").raise_for_status().json()[0]
        require(
            not plan["enabled"] and plan["history"][0]["status"] == "success",
            "Paused schedule and receipt",
        )
        signals = c.get("community?intake=2027").raise_for_status().json()
        require(not signals["mine"][0]["share"] and not signals["groups"], "Private progress visibility")
        created = c.post("tasks", json={"title": "After restore"}).raise_for_status().json()
        require(created["id"] > app_record["tasks"][0]["id"], "New writes and primary key sequence")
        c.post("auth/logout").raise_for_status()


@contextmanager
def sqlite_pair():
    with tempfile.TemporaryDirectory(prefix="shortlist-drill-") as temp:
        source, copy, target = [Path(temp) / name for name in ("source.db", "copy.db", "restored.db")]

        def restore():
            for a, b in [(source, copy), (copy, target)]:
                with contextmanager_connection(a) as original, contextmanager_connection(b) as restored:
                    original.backup(restored)
            return copy.stat().st_size

        yield f"sqlite:///{source}", f"sqlite:///{target}", restore


@contextmanager
def contextmanager_connection(path):
    conn = sqlite3.connect(str(path))
    try:
        yield conn
    finally:
        conn.close()


def docker(*args, **kwargs):
    return subprocess.check_output(["docker", *args], timeout=25, text=True, **kwargs).strip()


@contextmanager
def postgres_pair():
    import psycopg

    password = secrets.token_hex(24)
    cid = docker(
        "run",
        "--pull=never",
        "--rm",
        "--cpus=1",
        "--memory=384m",
        "-d",
        "-e",
        "POSTGRES_PASSWORD",
        "-e",
        "POSTGRES_DB=drill_source",
        "-p",
        "127.0.0.1::5432",
        "postgres:17.6-alpine",
        "-c",
        "shared_buffers=32MB",
        env={**os.environ, "POSTGRES_PASSWORD": password},
    )
    try:
        port = int(docker("port", cid, "5432/tcp").split(":")[-1])
        local = f"postgresql://postgres:{password}@127.0.0.1:{port}/drill_source"
        for _ in range(80):
            try:
                with psycopg.connect(local, connect_timeout=2) as db:
                    require(
                        db.execute("SELECT to_regclass('public.users')").fetchone()[0] is None,
                        "Expected an empty temporary database",
                    )
                break
            except psycopg.OperationalError:
                time.sleep(0.25)
        else:
            raise RuntimeError("Temporary PostgreSQL unavailable")

        def restore():
            archive = "/tmp/recovery.dump"
            docker(
                "exec",
                cid,
                "pg_dump",
                "-U",
                "postgres",
                "-Fc",
                "--no-owner",
                "--no-acl",
                "-f",
                archive,
                "drill_source",
            )
            docker("exec", cid, "createdb", "-U", "postgres", "drill_restored")
            docker(
                "exec",
                cid,
                "pg_restore",
                "-U",
                "postgres",
                "--exit-on-error",
                "--single-transaction",
                "--no-owner",
                "--no-acl",
                "-d",
                "drill_restored",
                archive,
            )
            return int(docker("exec", cid, "stat", "-c", "%s", archive))

        db_url = local.replace("postgresql://", "postgresql+psycopg://")
        yield db_url, db_url.removesuffix("drill_source") + "drill_restored", restore
    finally:
        docker("rm", "-f", cid)


def run(kind):
    with postgres_pair() if kind == "postgres" else sqlite_pair() as (source, target, restore):
        migrate(source)
        credentials = synthetic_workspace(source)
        expected = snapshot(source)
        size = restore()
        require(size > 0 and snapshot(target) == expected, "Restored database content")
        invalidate_restored_credentials(target)
        verify_login(target, *credentials)
        require(snapshot(source) == expected, "Original database unchanged")
    print(
        json.dumps(
            dict(
                database=kind,
                revision=expected[0],
                tables=len(expected[1]),
                rows=sum(len(records) for records in expected[1].values()),
                archive_bytes=size,
                verified=True,
                temporary_resources_removed=True,
            )
        )
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="使用独立合成数据验证 Shortlist 数据库备份与恢复。")
    parser.add_argument("--database", choices=("sqlite", "postgres", "both"), default="sqlite")
    args = parser.parse_args()

    def stop(*unused):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    os.environ["DATABASE_URL"] = "sqlite://"
    for kind in ("sqlite", "postgres") if args.database == "both" else [args.database]:
        run(kind)
