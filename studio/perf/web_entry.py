"""Build an isolated Next.js standalone server and observe a complete local HTTP round trip."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import tempfile
import time

import httpx

HERE = Path(__file__).resolve().parent


@contextmanager
def build():
    with tempfile.TemporaryDirectory(prefix="shortlist-entry-") as tmp:
        root = Path(tmp)
        commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=HERE, text=True).strip()
        source = subprocess.check_output(["git", "archive", commit, "web"], cwd=HERE.parent)
        subprocess.run(["tar", "-xf", "-", "-C", tmp], input=source, check=True)
        env = {**os.environ, "NEXT_TELEMETRY_DISABLED": "1"}
        for args in (["ci", "--prefer-offline", "--no-audit", "--no-fund"], ["run", "build"]):
            subprocess.run(["npm", *args], env=env, cwd=root / "web", timeout=180, check=True)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        yield root, port, commit


class Meter:
    def __init__(self, proc, path):
        self.proc = proc
        self.path = path
        self.number = 0

    def sample(self, metrics):
        rss, cpu = subprocess.check_output(
            ["ps", "-p", str(self.proc.pid), "-o", "rss=,%cpu="], text=True
        ).split()
        metrics["web_rss_mib"] = round(int(rss) / 1024, 1)
        metrics["web_cpu_percent"] = float(cpu)
        if metrics["web_rss_mib"] > 768:
            raise RuntimeError("Stopped to protect host resources")

    def read(self):
        self.number += 1
        self.proc.send_signal(signal.SIGUSR2)
        for _ in range(200):
            if self.path.exists():
                rows = self.path.read_text().splitlines()
                if len(rows) == self.number and rows[-1].endswith("}"):
                    return json.loads(rows[-1])
            time.sleep(0.01)
        raise RuntimeError("Missing test-only Web request counts")


@contextmanager
def serve(root, port, api_port):
    local = "http://127.0.0.1:"
    log = root / "counts.jsonl"
    proc = subprocess.Popen(
        ["node", "--require", str(HERE / "web_meter.cjs"), "server.js"],
        cwd=root / "web/.next/standalone",
        env={
            "PATH": os.environ["PATH"],
            "HOME": str(root),
            "NODE_ENV": "production",
            "NEXT_TELEMETRY_DISABLED": "1",
            "HOSTNAME": "127.0.0.1",
            "PORT": str(port),
            "API_ORIGIN": local + str(api_port),
            "WEB_METER_FILE": str(log),
        },
    )
    try:
        with httpx.Client(timeout=2, trust_env=False) as client:
            for _ in range(100):
                if proc.poll() is not None:
                    raise RuntimeError("Test web process exited early")
                try:
                    res = client.get(local + str(port) + "/api/v1/health")
                    if res.status_code == 200 and res.json().get("ok"):
                        break
                except httpx.HTTPError:
                    pass
                time.sleep(0.1)
            else:
                raise RuntimeError("Test web startup timed out")
        yield Meter(proc, log)
    finally:
        proc.terminate()
        try:
            proc.wait(5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
