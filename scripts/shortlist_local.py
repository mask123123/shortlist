"""Start the local Shortlist beta after building app/web. Stop with Ctrl-C."""
import os
from pathlib import Path
import secrets
import signal
import subprocess
import time

from advisor.config import ROOT, settings, NEBIUS_URL


def main():
    os.umask(0o077)
    home = ROOT / "var/shortlist"
    home.mkdir(parents=True, exist_ok=True)
    invite = home / "invite.txt"
    if not invite.exists():
        invite.write_text(secrets.token_urlsafe(18) + "\n")
    key_file = home / "bridge.key"
    if not key_file.exists():
        key_file.write_text(secrets.token_hex(32))
    key = key_file.read_text().strip()
    local = {}
    if not settings.linq_enabled:
        share_file = home / "local-share.key"
        if not share_file.exists():
            share_file.write_text(secrets.token_hex(32))
        local = {"PROFILE_SHARE_KEY": share_file.read_text().strip(), "SHORTLIST_LOCAL_PAIRING": "1"}
    server = ROOT / "app/server"
    web = ROOT / "app/web/.next/standalone"
    if not (web / "server.js").exists():
        raise SystemExit("Build first: cd app/web && npm run build")
    for link, target in [("public", "../../public"), (".next/static", "../../static")]:
        if not (web / link).exists():
            (web / link).symlink_to(target, target_is_directory=True)
    workspace_url = "http://127.0.0.1:18377"
    advisor_url = "http://127.0.0.1:8017"
    shared = {"PATH": os.environ["PATH"], "HOME": str(Path.home())}
    if settings.llm_enabled and settings.llm_base_url.rstrip("/") != NEBIUS_URL:
        raise SystemExit("Use the Nebius Token Factory endpoint for this beta.")
    children = []

    def start(cwd, args, env):
        children.append(subprocess.Popen(args, cwd=cwd, env={**shared, **env}))

    def stop(*_):
        raise SystemExit

    signal.signal(signal.SIGTERM, stop)
    try:
        flags = ["--host", "127.0.0.1", "--no-access-log", "--port"]
        start(ROOT, [".venv/bin/uvicorn", "advisor.main:app", *flags, "8017"], {
            **os.environ, **local, "WORKSPACE_BRIDGE_KEY": key, "WORKSPACE_API_ORIGIN": "http://127.0.0.1:18378",
            "WORKSPACE_URL": workspace_url, "PUBLIC_URL": advisor_url,
            "DB_PATH": str(home / ("local.db" if local else "advisor.db")), "MS_PROJECT_SLUG": "", "MS_INGEST_KEY": "",
        })
        start(server, [".venv/bin/uvicorn", "main:app", *flags, "18378"], {
            "WORKSPACE_BRIDGE_KEY": key,
            "ALLOWED_ORIGINS": workspace_url, "ADVISOR_ORIGIN": advisor_url,
            "DATABASE_URL": "sqlite:///" + str(home / "workspace.db"),
            "INVITE_CODE": invite.read_text().strip(), "CATALOG_DB": str(settings.catalog_db),
            "NEBIUS_API_KEY": settings.llm_api_key, "NEBIUS_MODEL_ID": settings.llm_model,
        })
        start(web, ["node", "server.js"], {
            "HOSTNAME": "127.0.0.1", "PORT": "18377", "NEXT_TELEMETRY_DISABLED": "1",
            "API_ORIGIN": "http://127.0.0.1:18378",
        })
        print(f"Shortlist {workspace_url} | Invite file {invite} | Advisor {advisor_url}", flush=True)
        while all(child.poll() is None for child in children):
            time.sleep(1)
        raise SystemExit("A local service stopped. Check the output above.")
    except KeyboardInterrupt:
        pass
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
        for child in children:
            child.wait()


if __name__ == "__main__":
    main()
