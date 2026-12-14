"""Open real, separate TCP connections, then send one authenticated request per account."""

import argparse
import asyncio
from collections import Counter
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
import hashlib
import json
import os
import platform
import random
import re
import resource
import signal
import socket
import subprocess
import sys
import time
import httpx
import psycopg

from run import HERE, SERVER, postgres, seed, summarize, verified, sample, guard

# Each ten accounts run this distribution. No user issues more than one request per wave.
OPS = [
    "GET profile",
    "GET tasks",
    "GET applications",
    "GET documents",
    "GET programs",
    "PATCH tasks",
    "GET applications",
    "GET profile",
    "GET tasks",
    "PUT profile",
]


@contextmanager
def api(env, ungated):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        proc = subprocess.Popen(
            [sys.executable, str(HERE / "probe.py")],
            cwd=SERVER,
            pass_fds=(sock.fileno(),),
            env={**env, "PERF_FD": str(sock.fileno()), "PERF_UNGATED": "yes" if ungated else "no"},
        )
        try:
            with httpx.Client(timeout=1, trust_env=False) as c:
                for _ in range(100):
                    if proc.poll() is not None:
                        raise RuntimeError("Test API unavailable")
                    try:
                        if c.get(f"http://127.0.0.1:{port}/api/v1/health").status_code == 200:
                            break
                    except httpx.HTTPError:
                        pass
                    time.sleep(0.1)
                else:
                    raise RuntimeError("Test API startup timed out")
            yield proc.pid, port
        finally:
            proc.terminate()
            try:
                proc.wait(4)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def packet(user, token, port, stage, through_web=False):
    op = OPS[(user - 1) % len(OPS)]
    method, path = op.split()
    if method == "PATCH":
        path += f"/{(user-1)*8+1}"
    change = None if method == "GET" else {"notes": f"burst-{stage}-{user}"}
    body = json.dumps(change).encode() if change else b""
    browser_headers = (
        f"X-Shortlist-User: {user}\r\nOrigin: http://127.0.0.1:{port}\r\n" if through_web else ""
    )
    raw = (
        f"{method} /api/v1/{path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
        f"{browser_headers}Cookie: shortlist_session={token}\r\nContent-Type: application/json\r\n"
        f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n"
    ).encode() + body
    return op, change, raw


async def response_body(reader, headers):
    # Next streams the upstream JSON using HTTP/1.1 chunked transfer encoding.
    limit = 4 * 1024 * 1024
    length = re.search(rb"(?i)content-length:\s*([0-9]+)", headers)
    if length and int(length[1]) <= limit:
        return await reader.readexactly(int(length[1]))
    if not re.search(rb"(?i)transfer-encoding:\s*chunked", headers):
        raise ValueError("Unexpected response framing")
    body = bytearray()
    while True:
        size = int((await reader.readuntil(b"\r\n")).split(b";")[0], 16)
        if size < 0 or size + len(body) > limit:
            raise ValueError("Unexpected response size")
        body.extend(await reader.readexactly(size))
        if await reader.readexactly(2) != b"\r\n":
            raise ValueError("Invalid chunk")
        if not size:
            return body


async def wave(client, port, tokens, count, deadline, through_web=False):
    await client.delete("/__measure")
    total_start = time.perf_counter()
    active, peak = 0, 0
    gate = asyncio.Event()
    ids = list(range(1, count + 1))
    random.Random(2026).shuffle(ids)
    ready = {}

    async def connect(i):
        ready[i] = await asyncio.open_connection("127.0.0.1", port)

    async def request(i):
        nonlocal active, peak
        reader, writer = ready[i]
        op, change, raw = packet(i, tokens[i - 1], port, count, through_web)
        await gate.wait()
        sent = time.perf_counter()
        active += 1
        peak = max(peak, active)
        outcome = "ok"
        finished = None
        try:
            async with asyncio.timeout(deadline):
                writer.write(raw)
                await writer.drain()
                headers = await reader.readuntil(b"\r\n\r\n")
                code = headers.split()[1]
                if code != b"200":
                    outcome = "http_" + code.decode()
                else:
                    body = await response_body(reader, headers)
                    finished = time.perf_counter()
                    row = json.loads(body)
                    if op == "GET programs":
                        ok = {
                            p["application_id"] for p in row if p["application_id"] is not None
                        } == set(range(3 * i - 2, 3 * i + 1)) and sum(p["favorite"] for p in row) == 5
                    else:
                        ok = verified(op, row, i, change)
                    if not ok:
                        outcome = "identity_or_content"
        except TimeoutError:
            outcome = "timeout"
        except (ConnectionError, asyncio.IncompleteReadError):
            outcome = "connection"
        except (ValueError, KeyError, TypeError, IndexError):
            outcome = "payload"
        finally:
            active -= 1
            writer.close()
        return op, outcome, sent, (finished or time.perf_counter()) - sent

    try:
        async with asyncio.timeout(15):
            for block in range(0, count, 32):
                async with asyncio.TaskGroup() as connections:
                    for i in ids[block : block + 32]:
                        connections.create_task(connect(i))
                await asyncio.sleep(0.002)
        begin_prepare = time.perf_counter()
        async with asyncio.TaskGroup() as group:
            tasks = [group.create_task(request(i)) for i in ids]
            await asyncio.sleep(0)
            begin = time.perf_counter()
            gate.set()
        end = time.perf_counter()
        items = [t.result() for t in tasks]
        app = (await client.get("/__measure")).json()
        sent = [item[2] for item in items]
        errors = Counter(item[1] for item in items if item[1] != "ok")
        writes = [item for item in items if not item[0].startswith("GET")]
        good = [item for item in items if item[1] == "ok"]
        result = dict(
            sessions=count,
            client_peak=peak,
            server=app,
            errors=errors,
            failed=count - len(good),
            error_percent=round(100 * (count - len(good)) / count, 3),
            write_count=len(writes),
            write_errors=sum(item[1] != "ok" for item in writes),
            tcp_setup_ms=round((begin_prepare - total_start) * 1000, 2),
            release_spread_ms=round((max(sent) - min(sent)) * 1000, 2),
            seconds=round(end - begin, 4),
            success_qps=round(len(good) / (end - begin), 2),
            successful=summarize([item[3] * 1000 for item in good]) if good else None,
            endpoints={},
        )
        for op in sorted(set(OPS)):
            durations = [item[3] * 1000 for item in good if item[0] == op]
            if durations:
                result["endpoints"][op] = summarize(durations)
        print(
            count,
            "peak at server",
            app.get("peak_before_headers"),
            "errors",
            dict(errors),
            "ok/s",
            result["success_qps"],
            result["successful"],
            flush=True,
        )
        return result
    finally:
        for _, writer in ready.values():
            writer.close()


async def measure(cid, pid, port, tokens, ungated, web_port=None, meter=None):
    samples = []

    async def record():
        samples.append(await asyncio.to_thread(sample, cid, pid))
        if meter:
            await asyncio.to_thread(meter.sample, samples[-1])
        guard(samples)

    async def monitor():
        while True:
            await asyncio.sleep(0.5)
            await record()

    stages = []
    async with httpx.AsyncClient(
        base_url=f"http://127.0.0.1:{port}", timeout=4, trust_env=False
    ) as client:
        await record()
        async with asyncio.TaskGroup() as group:
            observer = group.create_task(monitor())
            for count in [10, 100] if ungated else [10, 100, 250, 500, 1000]:
                report = await wave(
                    client, web_port or port, tokens, count, 4 if ungated else 12, bool(meter)
                )
                if meter:
                    report["web"] = await asyncio.to_thread(meter.read)
                    print("Web request lifetimes", report["web"], flush=True)
                    if not report["failed"] and (
                        report["web"]["accepted"] != count
                        or report["web"]["finished"] != count
                        or report["server"].get("accepted") != count
                    ):
                        raise RuntimeError("Incomplete Web/API observations")
                stages.append(report)
                if report["failed"] or report["seconds"] > 8:
                    break
                await asyncio.sleep(0.15)
            observer.cancel()
        await record()
    return stages, samples


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--ungated", action="store_true", help="Run only 10/100 to diagnose pool starvation"
    )
    parser.add_argument(
        "--via-web", action="store_true", help="Include an isolated Next production build from HEAD"
    )
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    if args.via_web and args.ungated:
        parser.error("Web tests always include admission control")
    if not re.fullmatch("[a-z0-9_-]+", args.output):
        parser.error("Choose a fresh report name")
    path = HERE / (args.output + ".json")
    if path.exists():
        parser.error("Refusing to overwrite a report")
    if resource.getrlimit(resource.RLIMIT_NOFILE)[0] < 1300:
        parser.error("A process file-descriptor limit of 1300 or more is required")

    def stop(*unused):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    os.nice(8)
    meta = {
        "time_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "ungated": args.ungated,
        "python": platform.python_version(),
        "host": platform.system() + " " + platform.machine(),
        "source_hashes": {
            name: hashlib.sha256((SERVER / name).read_bytes()).hexdigest()
            for name in [
                "main.py",
                "storage.py",
                "programs.py",
                "catalog/leads.json",
                "catalog/reviewed.json",
            ]
        },
    }
    if args.via_web:
        import web_entry

        meta["node"] = subprocess.check_output(["node", "--version"], text=True).strip()
        meta["entry"] = "next-standalone"
    with web_entry.build() if args.via_web else nullcontext() as built, postgres() as (cid, env):
        if built:
            root, web_port, meta["web_commit"] = built
            env["ALLOWED_ORIGINS"] = f"http://127.0.0.1:{web_port}"
        tokens = seed(env["DATABASE_URL"])
        with api(env, args.ungated) as (pid, port):
            if built:
                with web_entry.serve(root, web_port, port) as meter:
                    reports, samples = asyncio.run(
                        measure(cid, pid, port, tokens, False, web_port, meter)
                    )
            else:
                reports, samples = asyncio.run(measure(cid, pid, port, tokens, args.ungated))
        last = reports[-1]
        with psycopg.connect(env["DATABASE_URL"]) as db:
            saved = db.execute(
                """
               SELECT count(*) FROM users u JOIN tasks t ON t.user_id=u.id AND t.id=8*(u.id-1)+1
               WHERE u.id<=%s AND mod(u.id,10) IN (6,0)
               AND (CASE WHEN mod(u.id,10)=6 THEN t.notes ELSE u.profile->>'notes' END)=%s::text||u.id::text
            """,
                (last["sessions"], f"burst-{last['sessions']}-"),
            ).fetchone()[0]
    result = dict(meta=meta, stages=reports, verified_final_writes=saved, samples=samples)
    path.write_text(json.dumps(result, indent=2) + "\n")
    print("Persisted", saved, "of", last["write_count"], "writes. Test process and database removed.")
    if last["failed"] or saved != last["write_count"] or (not args.ungated and last["sessions"] != 1000):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
