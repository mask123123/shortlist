"""Reproducible local mixed load. Intentionally has no URL or database argument."""

import argparse
import asyncio
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
from importlib.metadata import version
import json
import math
import os
from pathlib import Path
import platform
import random
import re
import secrets
import signal
import socket
import subprocess
import sys
import time

import httpx
import psycopg

HERE = Path(__file__).resolve().parent
SERVER = HERE.parent / "server"
IMAGE = "postgres:17.6-alpine"
PROFILES = 1000
REQUESTS = ["GET programs", "GET profile", "GET applications"]
MIX = [(1, 24), (4, 100), (8, PROFILES)]
START = """
import os
import programs
import uvicorn
if os.environ['PERF_CODEC'] == 'baseline':
    # Only for reproducing the former return-list behavior on the optimized tree.
    programs.JSONResponse = lambda content: content
uvicorn.run('main:app',fd=int(os.environ['PERF_FD']),access_log=False,log_level='warning')
"""


def docker(*args, **kwargs):
    return subprocess.check_output(["docker", *args], text=True, timeout=20, **kwargs).strip()


@contextmanager
def postgres():
    # Never use an ambient database URL or publish off the loopback interface.
    secret = secrets.token_hex(24)
    cid = docker(
        "run",
        "--pull=never",
        "--rm",
        "-d",
        "--cpus=1",
        "--memory=384m",
        "-e",
        "POSTGRES_PASSWORD",
        "-p",
        "127.0.0.1::5432",
        IMAGE,
        "-c",
        "shared_buffers=32MB",
        env={**os.environ, "POSTGRES_PASSWORD": secret},
    )
    try:
        port = int(docker("port", cid, "5432/tcp").split(":")[-1])
        url = f"postgresql://postgres:{secret}@127.0.0.1:{port}/postgres"
        for _ in range(80):
            try:
                with psycopg.connect(url, connect_timeout=2) as db:
                    pg = db.execute("SHOW server_version").fetchone()[0]
                    if (
                        not pg.startswith("17.6")
                        or db.execute("SELECT to_regclass('public.users')").fetchone()[0]
                    ):
                        raise RuntimeError("Expected a fresh PostgreSQL 17.6 database")
                break
            except psycopg.OperationalError:
                time.sleep(0.25)
        else:
            raise RuntimeError("Temporary database did not start")
        env = {
            **os.environ,
            "DATABASE_URL": url,
            "COOKIE_SECURE": "false",
            "INVITE_CODE": "",
            "PYTHONDONTWRITEBYTECODE": "1",
        }
        subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=SERVER,
            env=env,
            timeout=15,
            check=True,
        )
        yield cid, env
    finally:
        docker("rm", "-f", cid)


@contextmanager
def web(env, codec):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        proc = subprocess.Popen(
            [sys.executable, "-c", START],
            cwd=SERVER,
            pass_fds=(sock.fileno(),),
            env={**env, "PERF_FD": str(sock.fileno()), "PERF_CODEC": codec},
        )
        try:
            url = f"http://127.0.0.1:{port}/api/v1/"
            with httpx.Client(trust_env=False, timeout=0.8) as c:
                for _ in range(60):
                    if proc.poll() is not None:
                        raise RuntimeError("Isolated application failed to start")
                    try:
                        if c.get(url + "health").status_code == 200:
                            break
                    except httpx.HTTPError:
                        pass
                    time.sleep(0.1)
                else:
                    raise RuntimeError("Isolated application not ready")
            yield proc.pid, url
        finally:
            proc.terminate()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def seed(url):
    tokens = [secrets.token_urlsafe(32) for _ in range(PROFILES)]
    with psycopg.connect(url) as db:
        db.execute(
            """
        INSERT INTO users (id,email,name,password_hash,profile,created_at)
        SELECT n,'bench-'||n||'@example.com','Bench-'||n,'disabled',
            json_build_object('gpa',3.0+(n%9)/10.0,'gpa_scale',4,'ielts',6+(n%5)/2.0,
                'work_months',n%30,'countries',ARRAY['Singapore','Hong Kong'],
                'fields',ARRAY['Finance'],'budget_currency','HKD','budget',400000,'onboarded',true),
            now()
        FROM generate_series(1,1000) n;
        INSERT INTO applications (id,user_id,slug,status,deadline,notes,created_at,updated_at)
        SELECT (n-1)*3+m,n,(ARRAY['cityu-ma-gbm','cuhk-msc-finance','hku-mfin'])[m],
            'preparing','2027-03-01','Bench-'||n,now(),now()
        FROM users u CROSS JOIN LATERAL (SELECT u.id AS n) s CROSS JOIN generate_series(1,3) m;
        INSERT INTO favorites (user_id,slug)
        SELECT id,unnest(ARRAY['cityu-ma-gbm','cuhk-msc-finance','hku-mfin','hkust-msba','ntu-msc-business-analytics']) FROM users;
        INSERT INTO tasks (id,user_id,application_id,title,due_date,done,created_at)
        SELECT (n-1)*8+m,n,(n-1)*3+1+(m%3),'Bench-'||n,'2027-02-15',false,now()
        FROM generate_series(1,1000) n CROSS JOIN generate_series(1,8) m;
        INSERT INTO documents (id,user_id,group_id,name,type,filename,notes,version,created_at)
        SELECT (n-1)*3+m,n,md5(n||'/'||m),'Bench-'||n,'PS','sample.md','',1,now()
        FROM generate_series(1,1000) n CROSS JOIN generate_series(1,3) m;
        INSERT INTO application_documents SELECT id, id, group_id FROM documents;
        """
        )
        with db.cursor().copy("COPY logins(token_hash, user_id, expires_at) FROM STDIN") as copy:
            for i, token in enumerate(tokens, 1):
                copy.write_row((hashlib.sha256(token.encode()).hexdigest(), i, "2099-01-01"))
        db.execute("ANALYZE")
    return tokens


def sample(cid, pid):
    stats = docker("exec", cid, "cat", "/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/cpu.stat")
    pg_memory = int(stats.splitlines()[0]) / 1048576
    pg_cpu = int(re.search(r"usage_usec (\d+)", stats)[1]) / 1e6
    processes = {}
    for label, proc in (("api", pid), ("driver", os.getpid())):
        rss, cpu = subprocess.check_output(
            ["ps", "-p", str(proc), "-o", "rss=,%cpu="], text=True
        ).split()
        processes[label + "_rss_mib"] = round(int(rss) / 1024, 1)
        processes[label + "_cpu_percent"] = float(cpu)
    room = 100
    if sys.platform == "darwin":
        result = subprocess.check_output(["memory_pressure", "-Q"], text=True, timeout=3)
        room = int(re.search(r"free percentage: (\d+)%", result)[1])
    return {
        **processes,
        "pg_memory_mib": round(pg_memory, 1),
        "pg_cpu_seconds": pg_cpu,
        "free_percent": room,
        "load_1m": os.getloadavg()[0],
    }


def guard(samples):
    s = samples[-1]
    if (
        s["free_percent"] < 10
        or s["api_rss_mib"] > 512
        or s["driver_rss_mib"] > 512
        or s["pg_memory_mib"] > 350
        or s["load_1m"] > (os.cpu_count() or 1) * 2
    ):
        raise RuntimeError("Stopped to protect host resources")


def summarize(ms):
    order = sorted(ms)

    def percentile(q):
        return round(order[math.ceil(len(order) * q) - 1], 2)

    return {
        "requests": len(ms),
        "p50_ms": percentile(0.5),
        "p95_ms": percentile(0.95),
        "p99_ms": percentile(0.99),
        "max_ms": round(order[-1], 2),
    }


def verified(op, row, uid, changed):
    marker = f"Bench-{uid}"
    if op == "GET programs":
        return (
            len(row) == 106
            and {p["application_id"] for p in row if p["application_id"] is not None}
            == set(range(uid * 3 - 2, uid * 3 + 1))
            and sum(p["favorite"] for p in row) == 5
        )
    if op.endswith("profile"):
        return row["name"] == marker and (op.startswith("GET") or row["notes"] == changed["notes"])
    if op == "GET applications":
        return len(row) == 3 and all(
            r["notes"] == marker and r["documents"][0]["name"] == marker for r in row
        )
    if op == "PATCH tasks":
        return row["title"] == marker and row["notes"] == changed["notes"]
    if op == "GET documents":
        return len(row) == 3 and all(r["name"] == marker for r in row)
    return len(row) == 8 and all(r["title"] == marker for r in row)


async def stage(client, tokens, workers, count, label):
    stamps = []
    totals = Counter()
    ids = list(range(1, count + 1))
    random.Random(42).shuffle(ids)
    active, peak = 0, 0

    async def worker(index):
        nonlocal active, peak
        for user in ids[index::workers]:
            operations = REQUESTS + [
                "GET tasks" if user % 2 else "GET documents",
                "PATCH tasks" if user % 2 else "PUT profile",
            ]
            random.Random(1000 + user).shuffle(operations)
            for op in operations:
                verb, path = op.split()
                if verb == "PATCH":
                    path += f"/{(user-1)*8+1}"
                changes = None if verb == "GET" else {"notes": f"{label}-{user}"}
                active += 1
                peak = max(peak, active)
                before = time.perf_counter()
                try:
                    res = await client.request(
                        verb,
                        path,
                        headers={"cookie": "shortlist_session=" + tokens[user - 1]},
                        json=changes,
                    )
                    elapsed = (time.perf_counter() - before) * 1000
                finally:
                    active -= 1
                if res.status_code != 200 or not verified(op, res.json(), user, changes):
                    raise RuntimeError(
                        f"Failed synthetic identity or payload check: {op} {res.status_code}"
                    )
                stamps.append((op, elapsed))
                totals[op] += len(res.content)

    begin = time.perf_counter()
    async with asyncio.TaskGroup() as group:
        for i in range(workers):
            group.create_task(worker(i))
    duration = time.perf_counter() - begin
    result = {
        "users": count,
        "workers": workers,
        "max_inflight": peak,
        "seconds": round(duration, 3),
        "qps": round(len(stamps) / duration, 2),
        "failed": 0,
        "response_mib": round(sum(totals.values()) / 1048576, 2),
        **summarize([duration for _, duration in stamps]),
    }
    result["endpoints"] = {
        op: {**summarize([ms for key, ms in stamps if key == op]), "response_bytes": totals[op]}
        for op in sorted(totals)
    }
    print(f"{count} sessions, peak {peak}: {result['qps']} req/s, P95 {result['p95_ms']} ms", flush=True)
    return result


async def load(cid, pid, url, tokens, rounds, minutes):
    samples = [await asyncio.to_thread(sample, cid, pid)]
    guard(samples)

    async def monitor():
        while True:
            await asyncio.sleep(2)
            samples.append(await asyncio.to_thread(sample, cid, pid))
            guard(samples)

    stages = []
    async with httpx.AsyncClient(
        base_url=url,
        timeout=8,
        trust_env=False,
        limits=httpx.Limits(max_connections=8, max_keepalive_connections=8),
    ) as client:
        async with asyncio.TaskGroup() as group:
            watcher = group.create_task(monitor())
            for workers, count in MIX[:2]:
                item = await stage(client, tokens, workers, count, f"stage-{len(stages)}")
                stages.append(item)
                if item["p95_ms"] > 2000:
                    raise RuntimeError("Stopped after slow stage")
            stop_at = time.perf_counter() + 60 * minutes
            while len(stages) < 2 + rounds or time.perf_counter() < stop_at:
                item = await stage(client, tokens, *MIX[2], f"stage-{len(stages)}")
                stages.append(item)
                if item["p95_ms"] > 2000:
                    raise RuntimeError("Stopped after slow stage")
            watcher.cancel()
    samples.append(await asyncio.to_thread(sample, cid, pid))
    peaks = {
        k: max(s[k] for s in samples) for k in samples[0] if k not in {"free_percent", "pg_cpu_seconds"}
    }
    peaks.update(
        samples=len(samples),
        min_free_percent=min(s["free_percent"] for s in samples),
        pg_cpu_seconds=round(samples[-1]["pg_cpu_seconds"] - samples[0]["pg_cpu_seconds"], 2),
    )
    return stages, peaks


async def bounded(*args):
    async with asyncio.timeout(120 * args[-2] + 60 * args[-1]):
        return await load(*args)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--codec", choices=["current", "baseline"], default="current")
    duration = parser.add_mutually_exclusive_group()
    duration.add_argument("--rounds", type=int, default=1, choices=range(1, 31))
    duration.add_argument("--soak-minutes", type=int, default=0, choices=[0, 10, 30, 60])
    parser.add_argument("--output", required=True, type=str)
    args = parser.parse_args()
    if not re.fullmatch("[a-z0-9_-]+", args.output):
        parser.error("--output must be a new short name")
    output = HERE / (args.output + ".json")
    if output.exists():
        parser.error("Refusing to replace an existing report")

    def stop(*unused):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    os.nice(8)
    meta = {
        "codec": args.codec,
        "time_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "python": platform.python_version(),
        "host": platform.system() + " " + platform.machine(),
        "logical_cpus": os.cpu_count(),
        "image": IMAGE,
        "postgres_cpu_limit": 1,
        "postgres_memory_mib": 384,
        "users": PROFILES,
        "rounds": args.rounds,
        "soak_minutes": args.soak_minutes,
        "packages": {
            name: version(name) for name in ["httpx", "fastapi", "uvicorn", "SQLAlchemy", "psycopg"]
        },
        "source_hashes": {
            name: hashlib.sha256((SERVER / name).read_bytes()).hexdigest()
            for name in [
                "programs.py",
                "catalog/leads.json",
                "catalog/reviewed.json",
                "catalog/matching.py",
            ]
        },
    }
    with postgres() as (cid, env):
        tokens = seed(env["DATABASE_URL"])
        with web(env, args.codec) as (pid, url):
            stages, resources = asyncio.run(
                bounded(cid, pid, url, tokens, args.rounds, args.soak_minutes)
            )
        with psycopg.connect(env["DATABASE_URL"]) as db:
            writes = db.execute(
                """
               SELECT count(*) FROM users u JOIN tasks t ON t.user_id=u.id AND t.id=8*(u.id-1)+1
               WHERE (CASE WHEN mod(u.id,2)=1 THEN t.notes ELSE u.profile->>'notes' END)=%s::text||u.id::text
            """,
                (f"stage-{len(stages)-1}-",),
            ).fetchone()[0]
            if writes != PROFILES:
                raise RuntimeError("Persistent write check failed")
    output.write_text(
        json.dumps(
            dict(meta=meta, stages=stages, peaks=resources, verified_writes=writes),
            ensure_ascii=False,
            indent=2,
        )
        + "\n"
    )
    print("Temporary API and database removed. Report:", output.name)


if __name__ == "__main__":
    main()
