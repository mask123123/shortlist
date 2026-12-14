"""Exercise bounded queuing without a remote server or a real password."""

import asyncio

import pytest

from main import AdmissionControl


def test_waiters_do_not_run_sync_work_until_an_execution_slot_is_available():
    async def scenario():
        entered = asyncio.Event()
        proceed = asyncio.Event()
        calls = []
        statuses = []

        async def application(scope, receive, send):
            calls.append(scope["path"])
            entered.set()
            await proceed.wait()

        async def send(message):
            if message["type"] == "http.response.start":
                statuses.append(message["status"])
                assert dict(message["headers"])[b"retry-after"] == b"2"

        control = AdmissionControl(application, active=1, capacity=2, wait_seconds=0.05)

        async def request(path):
            await control({"type": "http", "path": path}, None, send)

        first = asyncio.create_task(request("/first"))
        await entered.wait()
        queued = asyncio.create_task(request("/wait"))
        await asyncio.sleep(0)
        assert calls == ["/first"] and control.pending == 2
        await request("/overflow")
        assert statuses == [503]
        await queued
        assert statuses == [503, 503] and control.pending == 1
        proceed.set()
        await first
        await request("/later")
        assert calls == ["/first", "/later"] and control.pending == 0

    asyncio.run(scenario())


def test_cancellation_and_failure_do_not_leak_execution_slots():
    async def scenario():
        entered = asyncio.Event()

        async def application(scope, receive, send):
            if scope["path"] == "/cancel":
                entered.set()
                await asyncio.Event().wait()
            elif scope["path"] == "/raise":
                raise RuntimeError("fixture")

        control = AdmissionControl(application, active=1, capacity=2, wait_seconds=0.1)

        async def request(path):
            await control({"type": "http", "path": path}, None, None)

        active = asyncio.create_task(request("/cancel"))
        await entered.wait()
        active.cancel()
        with pytest.raises(asyncio.CancelledError):
            await active
        with pytest.raises(RuntimeError):
            await request("/raise")
        await request("/ok")
        assert control.pending == 0

    asyncio.run(scenario())
