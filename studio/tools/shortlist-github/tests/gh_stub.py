"""Offline gh executable for tests. This script never opens a network connection."""
import base64
import hashlib
import json
import os
import sys
from pathlib import Path

root = Path(__file__).parent
args = sys.argv[1:]
assert args[:4] == ["api", "--hostname", "github.com", "--method"]
assert not any(key in os.environ for key in ["GH_TOKEN", "GH_DEBUG", "GITHUB_TOKEN", "GH_HOST"])
method, path = args[4], args[7]
assert method in {"GET","POST","PATCH"}
with (root / "calls").open("a") as log:
    log.write(method + "\n")
body = json.load(sys.stdin) if method != "GET" else {}
mode = (root / "mode").read_text() if (root / "mode").is_file() else ""
head = (root / "head").read_text() if (root / "head").is_file() else "a"*40
old_tree = "1"*40


def send(row):
    print(json.dumps(row))
    sys.exit(0)


def blob(data):
    sha = hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()
    (root / sha).write_bytes(data)
    return sha


def entry(path, value):
    return {"type":"blob","path":path,"mode":"100644","sha":blob(value),"size":len(value)}


def tree(path, sha):
    return {"type":"tree","path":path,"mode":"040000","sha":sha}


if path == "/user":
    send({"login":"ada","id":1})
assert path.startswith("/repos/ada/uni")
path = path.removeprefix("/repos/ada/uni")
if not path:
    send({"full_name":"ada/uni","owner":{"type":"User","id":7 if mode=="other" else 1},
          "archived":False,"permissions":{"push":True},"private":mode!="public","visibility":"private",
          "default_branch":"main","fork":False,"id":42})
if path == "/git/ref/heads/main":
    send({"object":{"type":"commit","sha":head}})
if path == "/git/commits/" + head:
    send({"tree":{"sha":old_tree if head.startswith("a") else "2"*40}})
if path.startswith("/git/trees/"):
    sha = path.split("/")[-1]
    if sha == old_tree or sha == "2"*40:
        rows = [entry("README.md",b"# Architecture\nProject uses FastAPI.\n# Example only\n"),
                entry("lib.py",b"def train_model(data):\n    return 0\n# contact@example.com\n"),
                entry("unsafe.py",b"password='redacted'\ndef chart(): pass\n"),
                entry("evil.py",b"def test():\n    open('NEVER_EXECUTE', 'w')\n")]
        if sha != old_tree:
            rows.append(tree("backups","3"*40))
    elif sha == "3"*40:
        version = (root / "version").read_text()
        rows = [tree(version,"4"*40)]
    elif sha == "4"*40:
        rows = json.loads((root / "entries").read_text())
        for row in rows:
            row["path"] = row["path"].split("/")[-1]
            row["size"] = (root / row["sha"]).stat().st_size
    else:
        sys.exit(1)
    send({"tree":rows,"truncated":False})
if path.startswith("/git/blobs/"):
    data = (root / path.split("/")[-1]).read_bytes()
    if mode == "tamper":
        data = b"!" + data[1:]
    send({"content":base64.b64encode(data).decode(),"encoding":"base64"})
if path == "/git/blobs" and method == "POST":
    send({"sha":blob(base64.b64decode(body["content"]))})
if path == "/git/trees" and method == "POST":
    assert body["base_tree"] == old_tree
    entries = body["tree"]
    version = entries[0]["path"].split("/")[1]
    for i, item in enumerate(entries):
        assert item["path"] == f"backups/{version}/part-{i:04d}.bin"
    (root / "version").write_text(version)
    (root / "entries").write_text(json.dumps(entries))
    send({"sha":"2"*40})
if path == "/git/commits" and method == "POST":
    assert body["parents"] == ["a"*40] and body["tree"] == "2"*40
    send({"sha":"b"*40})
if path == "/git/refs/heads/main" and method == "PATCH":
    assert body["force"] is False and body["sha"] == "b"*40
    (root / "head").write_text(body["sha"])
    send({"object":{"sha":body["sha"]}})
sys.exit(1)
