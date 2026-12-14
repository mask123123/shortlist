"""Isolated synthetic tenant on an ephemeral loopback port, no project database access."""

from pathlib import Path
import os
import secrets
import socket
import sys
import threading

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "server"))
os.environ.update(DATABASE_URL="sqlite:///" + str(Path.cwd() / "test.db"), COOKIE_SECURE="false")
from main import app

app.state.invite_code = secrets.token_urlsafe(24)
config = uvicorn.Config(app, host="127.0.0.1", port=0, log_level="error", access_log=False)
server = uvicorn.Server(config)
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    print(listener.getsockname()[1], app.state.invite_code, flush=True)

    def stop():
        os.read(0, 1)
        server.should_exit = True

    threading.Thread(target=stop, daemon=True).start()
    server.run(sockets=[listener])
