"""Standalone backend. Only the Electron parent may configure and access it."""

import json
import os
import secrets
import socket
import sys
import threading
from pathlib import Path


def run_check():
    # No settings or credentials travel through this pipe. Exit even if DNS or a remote
    # page is blocked when the Electron parent dies. The checker publishes atomically.
    def watch_parent():
        try:
            os.read(sys.stdin.fileno(), 1)
        finally:
            os._exit(1)

    threading.Thread(target=watch_parent, daemon=True).start()
    if getattr(sys, "frozen", False):
        import certifi

        os.environ["SSL_CERT_FILE"] = certifi.where()
    from catalog import local_check

    return local_check.main()


def run():
    import uvicorn

    settings = json.loads(sys.stdin.readline(16384))
    token = settings["token"]
    if not token or not settings["invite"]:
        raise RuntimeError("missing desktop credentials")
    os.environ.update(
        INVITE_CODE=settings["invite"],
        ALLOWED_ORIGINS=settings["origin"],
        COOKIE_SECURE="false",
        DATABASE_URL="sqlite:///" + str(Path.cwd() / "workspace.sqlite3"),
    )

    from main import app
    from fastapi import Request, Response
    from local_github import GitHubLink
    from local_mailbox import LocalMailbox
    from mac_keychain import system_keychain

    if getattr(sys, "frozen", False):
        import certifi

        os.environ["SSL_CERT_FILE"] = certifi.where()
    app.state.standalone = True
    app.state.github = GitHubLink(Path.cwd(), Path(settings["user_home"]))
    app.state.mailbox = LocalMailbox(settings["invite"], system_keychain())

    @app.middleware("http")
    async def desktop_access(request: Request, call_next):
        supplied = request.headers.get("x-shortlist-desktop", "")
        if not secrets.compare_digest(supplied.encode(), token.encode()):
            return Response(status_code=403)
        return await call_next(request)

    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=0,
        access_log=False,
        log_level="error",
        loop="asyncio",
        http="h11",
        ws="none",
        lifespan="on",
        proxy_headers=False,
    )
    server = uvicorn.Server(config)

    # A closed pipe also covers the parent being killed without a normal quit.
    def parent_watch():
        os.read(sys.stdin.fileno(), 1)
        server.should_exit = True

    threading.Thread(target=parent_watch, daemon=True).start()
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        print(listener.getsockname()[1], flush=True)
        server.run(sockets=[listener])


if __name__ == "__main__":
    os.umask(0o077)
    sys.dont_write_bytecode = True
    if len(sys.argv) == 3 and sys.argv[1] == "--catalog-check":
        sys.exit(run_check())
    if len(sys.argv) != 1:
        sys.exit(2)
    run()
