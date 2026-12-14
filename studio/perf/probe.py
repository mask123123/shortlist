"""Test-only ASGI counters around the real app, used only by burst.py on a private port."""

from collections import defaultdict
import os
from pathlib import Path
import sys

import anyio
import uvicorn
from starlette.responses import JSONResponse

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from main import app


class Meter:
    def __init__(self):
        self.data = defaultdict(int)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await app(scope, receive, send)
        if scope["path"] == "/__measure":
            snapshot = {
                **self.data,
                "db_checked_out": app.state.engine.pool.checkedout(),
                "threads_borrowed": anyio.to_thread.current_default_thread_limiter().borrowed_tokens,
            }
            if scope["method"] == "DELETE":
                self.data.clear()
            return await JSONResponse(snapshot)(scope, receive, send)
        if scope["path"] == "/api/v1/health":
            return await app(scope, receive, send)
        # No barrier, sleep, body buffering or response transformation on the server.
        data = self.data
        data["accepted"] += 1
        data["unanswered"] += 1
        data["unfinished"] += 1
        data["peak_before_headers"] = max(data["unanswered"], data["peak_before_headers"])
        data["peak_before_body_end"] = max(data["unfinished"], data["peak_before_body_end"])

        async def measured(message):
            if message["type"] == "http.response.start":
                data["unanswered"] -= 1
            if message["type"] == "http.response.body" and not message.get("more_body", False):
                data["unfinished"] -= 1
            await send(message)

        await app(scope, receive, measured)


if __name__ == "__main__":
    if os.environ.get("PERF_UNGATED") == "yes":
        app.user_middleware = [
            item for item in app.user_middleware if item.cls.__name__ != "AdmissionControl"
        ]
    uvicorn.run(
        Meter(),
        fd=int(os.environ["PERF_FD"]),
        access_log=False,
        log_level="critical",
        timeout_graceful_shutdown=1,
    )
