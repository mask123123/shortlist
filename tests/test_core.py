import asyncio
import base64
import hashlib
import hmac
import json
import time
from datetime import date

import pytest
from fastapi.testclient import TestClient

from advisor import brain, catalog, main, reminders, store
from advisor.config import settings
from advisor.linq import parse_inbound, verify_webhook
from advisor.privacy import redact, user_id
from advisor.profile import Profile, extract

SECRET = "whsec_" + base64.b64encode(b"k" * 32).decode()


def sign(body: bytes, ts: int | None = None, msg_id: str = "msg_1") -> dict:
    ts = ts or int(time.time())
    sig = base64.b64encode(hmac.new(b"k" * 32, f"{msg_id}.{ts}.".encode() + body, hashlib.sha256).digest()).decode()
    return {"webhook-id": msg_id, "webhook-timestamp": str(ts), "webhook-signature": f"v1,{sig}"}


def inbound(text: str, event_id: str = "evt_1") -> dict:
    return {
        "event_type": "message.received", "event_id": event_id,
        "data": {"chat": {"id": "chat_1", "is_group": False},
                 "sender_handle": {"handle": "+15551234567"},
                 "parts": [{"type": "text", "value": text}]},
    }


# ---- webhook security ----------------------------------------------------

def test_signature_valid_and_tampered():
    body = b'{"a":1}'
    assert verify_webhook(SECRET, body, sign(body))
    assert not verify_webhook(SECRET, b'{"a":2}', sign(body))


def test_signature_replay_rejected():
    body = b"{}"
    assert not verify_webhook(SECRET, body, sign(body, ts=int(time.time()) - 400))


def test_parse_inbound_ignores_groups_and_non_text():
    assert parse_inbound(inbound("hi"))["text"] == "hi"
    ev = inbound("hi"); ev["data"]["chat"]["is_group"] = True
    assert parse_inbound(ev) is None
    assert parse_inbound({"event_type": "message.sent"}) is None


# ---- privacy -------------------------------------------------------------

def test_user_id_is_hashed_and_stable():
    uid = user_id("+15551234567")
    assert uid.startswith("u_") and len(uid) == 26 and "555" not in uid
    assert uid == user_id("+15551234567")


def test_redact_keeps_advisor_text():
    assert redact("Hi! I'm Shortlist, see https://x.edu", user=False) == "Hi! I'm Shortlist, see https://x.edu"


def test_redact_keeps_dates():
    assert redact("Round 1: 2026-12-01; Round 2: 2027-03-01", user=False) == "Round 1: 2026-12-01; Round 2: 2027-03-01"


def test_redact():
    out = redact("I'm Alice Wang, email a@b.com, call +1 555 123 4567")
    assert "Alice" not in out and "a@b.com" not in out and "4567" not in out


# ---- understanding -------------------------------------------------------

def test_extract_full_background():
    got = extract("Quant finance in the US or UK, math major, GPA 3.7, GRE 168, budget $80k, fall 2027")
    assert got["target_field"] == "Quantitative Finance"
    assert set(got["countries"]) == {"USA", "UK"}
    assert got["gpa"] == 3.7 and got["gre_quant"] == 168
    assert got["budget_usd"] == 80000 and got["intake"] == "Fall 2027"


def test_new_fields_and_priority():
    assert extract("想读土木工程，美国")["target_field"] == "Civil Engineering"
    assert extract("operations research in Singapore")["target_field"] == "Industrial Engineering"
    assert extract("金融数学 硕士")["target_field"] == "Quantitative Finance"  # not plain Mathematics


def test_extract_gpa_scales():
    assert extract("GPA 88/100")["gpa"] == 3.52
    assert extract("my gpa is 3.9/4.3")["gpa"] == round(3.9 / 4.3 * 4, 2)


# ---- matching ------------------------------------------------------------

def test_shortlist_filters_and_tiers():
    p = Profile(target_field="Quantitative Finance", gpa=3.7, countries=["UK"])
    picks = catalog.shortlist(p)
    assert 0 < len(picks) <= 5
    assert all(prog.country == "UK" for prog, _ in picks)


# ---- conversation (rules only, no LLM) ------------------------------------

async def test_two_message_flow_gives_shortlist():
    uid = "u_test"
    store.upsert_user(uid, "linq")
    first = await brain.respond(uid, "START")
    assert "Shortlist" in first.bubbles[0]
    second = await brain.respond(uid, "quant finance in the US, math major, GPA 3.8")
    assert "Your shortlist" in second.bubbles[0]
    detail = await brain.respond(uid, "1")
    assert "🔗" in detail.bubbles[0]
    remind = await brain.respond(uid, "REMIND")
    assert "remind" in remind.bubbles[0].lower() or "✅" in remind.bubbles[0]
    assert store.watchlist(uid)


async def test_uncovered_field_is_honest():
    uid = "u_gap"
    store.upsert_user(uid, "web")
    r = await brain.respond(uid, "public health in the UK, biology major, GPA 3.5")
    assert "don't have verified" in r.bubbles[0]


# ---- reminders -----------------------------------------------------------

def test_reminder_due_window():
    uid = "u_rem"
    store.upsert_user(uid, "linq", "chat_9")
    prog = next(p for p in catalog.all_programs() if p.deadlines)
    store.watch(uid, [prog.slug], reminders=True)
    nd = prog.next_deadline(date(2026, 1, 1))
    assert nd
    on_day = date.fromordinal(nd[1].toordinal() - 10)
    assert reminders.due(on_day)
    far = date.fromordinal(nd[1].toordinal() - 60)
    assert not reminders.due(far)


# ---- HTTP ----------------------------------------------------------------

def test_http_endpoints(monkeypatch):
    sent = []

    async def fake_send(self, chat_id, bubbles):
        sent.extend(bubbles)
        return bubbles

    async def fake_typing(self, chat_id):
        pass

    monkeypatch.setattr("advisor.linq.LinqClient.send_bubbles", fake_send)
    monkeypatch.setattr("advisor.linq.LinqClient.typing", fake_typing)
    object.__setattr__(settings, "linq_webhook_secret", SECRET)
    c = TestClient(main.app)

    assert c.get("/").status_code == 200
    assert c.get("/api/health").json()["programs"] >= 53

    body = json.dumps(inbound("START")).encode()
    assert c.post("/webhooks/linq", content=body, headers=sign(body)).status_code == 200
    assert sent and "Shortlist" in sent[0]
    # Linq retry of the same event: no second reply
    n = len(sent)
    c.post("/webhooks/linq", content=body, headers=sign(body, msg_id="msg_2"))
    assert len(sent) == n
    # bad signature
    assert c.post("/webhooks/linq", content=body, headers={"webhook-id": "x"}).status_code == 401

    turns = c.get("/api/turns").json()["turns"]
    assert turns and all("+1555" not in t["text"] for t in turns)

    r = c.post("/api/brain", json={"text": "quant finance UK GPA 3.6"}).json()
    assert r["replies"] and r["session"]


def test_stop_silences(monkeypatch):
    sent = []

    async def fake_send(self, chat_id, bubbles):
        sent.extend(bubbles)
        return bubbles

    monkeypatch.setattr("advisor.linq.LinqClient.send_bubbles", fake_send)
    object.__setattr__(settings, "linq_webhook_secret", SECRET)
    c = TestClient(main.app)
    body = json.dumps(inbound("STOP", "evt_stop")).encode()
    c.post("/webhooks/linq", content=body, headers=sign(body))
    assert sent == []
    assert store.get_user(user_id("+15551234567"))["opted_out"] == 1


async def test_program_question_resolves_from_shortlist(monkeypatch):
    uid = "u_q"
    store.upsert_user(uid, "web")
    await brain.respond(uid, "quant finance in the UK, GPA 3.7")

    async def fake_llm(*a, **k):
        return {"profile": {}, "intent": "program_question", "program": "the imperial one"}

    monkeypatch.setattr(brain.llm, "chat_json", fake_llm)
    r = await brain.respond(uid, "tell me more about the imperial one")
    assert r.bubbles[0].startswith("Imperial College London")


async def test_linq_send_payload_shape():
    import httpx
    from advisor.linq import LinqClient
    seen = {}

    def handler(req):
        seen["body"] = json.loads(req.content)
        seen["path"] = req.url.path
        return httpx.Response(200, json={})

    c = LinqClient(api_key="k", base_url="https://x.test/v3")
    c._client = httpx.AsyncClient(base_url="https://x.test/v3", transport=httpx.MockTransport(handler))
    assert await c.send_bubbles("chat_1", ["hi"]) == ["hi"]
    assert seen["path"] == "/v3/chats/chat_1/messages"
    assert seen["body"] == {"message": {"parts": [{"type": "text", "value": "hi"}]}}


def test_fit_estimated_without_published_gpa():
    from dataclasses import replace
    base = catalog.by_slug("ucl-msc-cs")
    assert base.avg_gpa is None
    first_deg = replace(base, requirements="not suited for those with a first degree in computer science")
    assert catalog.requirement_gpa(first_deg) is None  # "first degree" = undergrad, not First-class
    assert catalog.requirement_gpa(replace(base, requirements="First-Class degree")) == 3.8
    assert catalog.requirement_gpa(replace(base, requirements="2:1 or First in Mathematics")) == 3.55
    assert catalog.requirement_gpa(replace(base, requirements="GPA of 3.0 or higher")) == 3.25
    p = Profile(target_field="Computer Science", countries=["UK", "Hong Kong"], gpa=3.7)
    picks = catalog.shortlist(p)
    assert picks and all(t != "Fit unknown" for _, t in picks)
    assert "≈" in brain.format_shortlist(p, picks)[0]


def test_reply_stats_only_real_ai_replies():
    assert store.reply_stats("linq") is None
    store.log_reply("linq", 900, used_llm=False)  # rule-only replies don't count toward the AI badge
    assert store.reply_stats("linq") is None
    for ms in (1200, 1500, 2600):
        store.log_reply("linq", ms, used_llm=True)
    s = store.reply_stats("linq")
    assert s == {"last_ms": 2600, "median_ms": 1500, "n": 3, "under_2s": 0.67}
    assert TestClient(main.app).get("/api/runtime").json()["imessage_replies"]["n"] == 3


async def test_inbound_logs_reply_time(monkeypatch):
    from advisor.linq import LinqClient

    async def fake_send(self, chat_id, bubbles):
        return bubbles

    async def fake_typing(self, chat_id):
        return None

    monkeypatch.setattr(LinqClient, "send_bubbles", fake_send)
    monkeypatch.setattr(LinqClient, "typing", fake_typing)
    await main.handle_inbound({"event_id": "e1", "chat_id": "c1", "sender": "+15550001111",
                               "text": "START", "received_at": time.monotonic()})
    row = store.db().execute("SELECT channel, total_ms, used_llm FROM replies").fetchone()
    assert row["channel"] == "linq" and 0 <= row["total_ms"] < 2000 and row["used_llm"] == 0



async def test_new_countries_replace_old_unless_adding():
    store.upsert_user("u_c", "web")

    def countries():
        return json.loads(store.get_user("u_c")["profile"])["countries"]

    await brain.respond("u_c", "CS masters in the UK or Hong Kong, computer science major, GPA 3.7")
    await brain.respond("u_c", "data science in the US, econ major, GPA 3.5")
    assert countries() == ["USA"]
    await brain.respond("u_c", "also Canada")
    assert countries() == ["Canada", "USA"]


# ---- Private workspace grants (mock signed webhooks, no outgoing requests) ----

def _private_client(monkeypatch):
    from dataclasses import replace
    from advisor import privacy, sharing

    config = replace(settings, linq_api_key="test", linq_phone="test", linq_webhook_secret=SECRET,
                     hash_secret="h"*32, share_key="ab"*32)
    for module in (main, privacy, sharing):
        monkeypatch.setattr(module, "settings", config)

    sent = []

    async def send(self, chat_id, bubbles):
        sent.extend(bubbles)
        return bubbles

    def unexpected(*args, **kwargs):
        raise AssertionError("Private requests must not call external services")

    monkeypatch.setattr(main.LinqClient, "send_bubbles", send)
    monkeypatch.setattr(main.LinqClient, "typing", unexpected)
    pinged = []

    async def ping(sender):
        pinged.append(sender)

    monkeypatch.setattr(main.telemetry, "ping_user", ping)
    monkeypatch.setattr(brain.llm, "chat_json", unexpected)
    client = TestClient(main.app)

    def receive(text, event_id, sender="+15551234567", group=False):
        event = inbound(text, event_id)
        event["data"]["sender_handle"]["handle"] = sender
        event["data"]["chat"]["is_group"] = group
        body = json.dumps(event).encode()
        sent.clear()
        assert client.post("/webhooks/linq", content=body, headers=sign(body)).status_code == 200
        return "\n".join(sent)

    receive.pinged = pinged
    return client, receive


def test_linked_users_still_count_as_real_users(monkeypatch):
    client, receive = _private_client(monkeypatch)
    receive("LINK", "group", group=True)
    assert receive.pinged == []  # ignored group messages are not users
    receive("LINK", "pair")
    receive("STATUS", "status")
    assert receive.pinged == ["+15551234567", "+15551234567"]  # every real direct inbound, hashed downstream


def test_linked_data_never_enters_public_chat(monkeypatch):
    from advisor import sharing

    client, receive = _private_client(monkeypatch)
    uid = user_id("+15551234567")
    assert client.post("/webhooks/linq", json=inbound("LINK")).status_code == 401
    assert not receive("LINK", "group", group=True)
    assert not receive("LINK", "unknown", group=None)
    assert not store.db().execute("SELECT * FROM pairing_codes").fetchall()
    code = receive("LINK", "pair").splitlines()[-1]
    assert code.startswith("SL-") and not receive("LINK", "pair")
    assert code not in str(tuple(store.db().execute("SELECT * FROM pairing_codes").fetchone()))
    assert client.post("/api/brain", json={"text":code}).status_code == 400
    fields = {"gpa":3.72, "target_field":"Data Science", "undergrad_major":"Statistics",
              "cv_summary":"Built synthetic forecasts"}
    grant = {"code":code, "consent":True, "fields":fields}
    assert client.post("/api/sharing", json=grant).json() == {"ok":True}
    assert client.post("/api/sharing", json=grant).status_code == 403
    assert client.get("/api/sharing").json() == {"phone":"test"}
    assert not receive("CV", "ambiguous", group=None)
    assert "No CV" in receive("CV", "other", "+15550001111")
    assert receive("简历", "resume") == fields["cv_summary"]
    assert "GPA 3.72" in receive("START", "start")
    assert "UK" in receive("in the UK", "countries")
    assert "🔗" in receive("1", "details")
    linked = sharing.read(uid)
    assert linked.fields == fields and linked.chat["countries"] == ["UK"]
    assert b"synthetic" not in linked.sealed and b"3.72" not in linked.sealed
    assert json.loads(store.get_user(uid)["profile"]) == {}
    assert not store.recent_turns(uid) and not client.get("/api/turns").json()["turns"]
    assert "revoked" in receive("UNLINK", "unlink")
    linked.save({"gpa":3.8})
    assert sharing.read(uid) is None and "No CV" in receive("CV", "after")
    assert not store.recent_turns(uid)


def test_grant_whitelist_expiry_and_revocation(monkeypatch):
    from advisor import sharing

    client, receive = _private_client(monkeypatch)
    uid = user_id("+15551234567")
    code = receive("LINK", "first").splitlines()[-1]
    grant = {"code":code, "consent":True, "fields":{"cv_summary":"Sample only"}}
    for invalid in ({"consent":False}, {"consent":1}, {"uid":"other"}, {"fields":{}},
                    {"fields":{"passport":"do-not-reflect"}}, {"fields":{"address":"do-not-reflect"}},
                    {"fields":{"cv_summary":"do-not-reflect@example.invalid"}},
                    {"fields":{"cv_summary":"ID AB1234567"}}, {"fields":{"target_field":"fake"}},
                    {"fields":{"gpa":4.1}}, {"fields":{"cv_summary":code}}):
        response = client.post("/api/sharing", json={**grant, **invalid})
        assert response.status_code == 400 and "do-not-reflect" not in response.text and code not in response.text
    assert client.post("/api/sharing", content="x"*16385, headers={"Content-Type":"application/json"}).status_code == 413
    with store.db() as db:
        db.execute("UPDATE pairing_codes SET expires=0")
    assert client.post("/api/sharing", json=grant).status_code == 403
    grant["code"] = receive("LINK", "next").splitlines()[-1]
    assert client.post("/api/sharing", json=grant).is_success
    grant.update(code=receive("LINK", "new").splitlines()[-1], fields={"gpa":3.2})
    assert client.post("/api/sharing", json=grant).is_success
    assert sharing.read(uid).fields == {"gpa":3.2}
    assert "No CV" in receive("CV", "after-change")
    with store.db() as db:
        db.execute("UPDATE shared_profiles SET sealed=randomblob(50)")
    assert "unavailable" in receive("START", "damaged")
    assert not store.recent_turns(uid)
    grant["code"] = receive("LINK", "last").splitlines()[-1]
    assert not receive("STOP", "stop-private")
    assert not sharing.read(uid) and not store.recent_turns(uid)
    assert client.post("/api/sharing", json=grant).status_code == 403


def test_sharing_off_without_configuration():
    client = TestClient(main.app)
    assert client.get("/api/sharing").json() == {"phone":None}
    assert client.post("/api/sharing", json={}).status_code == 503


def test_workspace_progress_is_opt_in_and_private(monkeypatch):
    client, receive = _private_client(monkeypatch)
    code = receive("LINK", "pair").splitlines()[-1]
    row = {"slug": "cmu-mscf", "stage": "preparing"}
    def grant(rows):
        return client.post("/api/sharing", json={"code":code, "consent":True, "fields":{"applications":rows}})

    for rows in ([], [row]*6, [dict(row, slug="unknown")], [dict(row, stage="private")], [dict(row, notes="secret")]):
        assert grant(rows).status_code == 400
    assert grant([row]).is_success
    assert not receive("STATUS", "group-status", group=True)
    assert "Carnegie Mellon" in receive("STATUS", "progress")
    assert "准备中" in receive("进度", "progress-zh")
    assert "Carnegie Mellon" not in receive("STATUS", "stranger", "+15550001111")
    assert "revoked" in receive("UNLINK", "unlink")
    assert "Carnegie Mellon" not in receive("STATUS", "after")
    assert not client.get("/api/turns").json()["turns"]


def test_workspace_handoff_only_contains_public_slug(monkeypatch):
    from dataclasses import replace
    config = replace(settings, workspace_url="https://workspace.example")
    monkeypatch.setattr(main, "settings", config)
    monkeypatch.setattr(brain, "settings", config)
    home = TestClient(main.app).get("/").text
    assert 'href="https://workspace.example/"' in home and 'href="/workspace/"' in home
    detail = brain.format_program(catalog.by_slug("cmu-mscf"))
    assert "https://workspace.example/?program=cmu-mscf" in detail


def test_live_scope_is_service_only_and_revocable(monkeypatch):
    import httpx

    client, receive = _private_client(monkeypatch)
    monkeypatch.setenv("WORKSPACE_BRIDGE_KEY", "k"*64)
    monkeypatch.setenv("WORKSPACE_API_ORIGIN", "http://127.0.0.1:18378")
    headers = {"X-Workspace-Key":"k"*64, "X-Workspace-Handle":"a"*64}
    scope = {"owner":1, "items":{"23":"fixture-date"}}
    grant = {"code":receive("LINK","link").splitlines()[-1], "consent":True, "live":scope,
             "fields":{"applications":[{"slug":"cmu-mscf","stage":"draft"}]}}
    assert client.post("/api/sharing", json=grant).status_code == 403
    assert client.post("/api/sharing", json=grant, headers=headers).is_success
    assert client.get("/api/sharing").json() == {"phone":"test"}
    assert client.get("/api/sharing", headers=headers).json()["live"]
    assert not client.get("/api/sharing", headers={**headers,"X-Workspace-Handle":"b"*64}).json()["linked"]
    assert client.delete("/api/sharing").status_code == 403

    async def query(transport, request):
        assert request.url.path == "/api/v1/internal/progress"
        assert json.loads(request.content) == scope
        assert request.headers["x-workspace-handle"] == headers["X-Workspace-Handle"]
        return httpx.Response(200, json=[{"slug":"cmu-mscf","stage":"interview"},
                                         {"slug":"princeton-mfin","stage":"offer"}])

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", query)
    update = receive("STATUS", "check")
    assert "Interview" in update and "Princeton" not in update
    assert client.delete("/api/sharing",headers=headers).is_success
    assert "No shared" in receive("STATUS","post-disconnect")
    assert not client.get("/api/turns").json()["turns"]


def test_local_channel_is_loopback_only_and_cannot_pair_another_account(monkeypatch):
    from dataclasses import replace
    from advisor import sharing

    monkeypatch.setattr(sharing, "settings", replace(settings, linq_api_key="", share_key="cd"*32))
    monkeypatch.setenv("WORKSPACE_BRIDGE_KEY", "k"*64)
    headers = {"X-Workspace-Key":"k"*64, "X-Workspace-Handle":"a"*64}
    other = {**headers, "X-Workspace-Handle":"b"*64}
    client = TestClient(main.app, client=("127.0.0.1", 1234))
    endpoint = "/api/sharing/local?command=LINK"
    assert client.post(endpoint, headers=headers).status_code == 404
    monkeypatch.setenv("SHORTLIST_LOCAL_PAIRING", "1")
    assert TestClient(main.app).post(endpoint, headers=headers).status_code == 404
    assert client.post(endpoint).status_code == 404
    code = client.post(endpoint, headers=headers).json()["code"]
    grant = {"code": code, "consent": True, "fields": {"target_field":"Finance","gpa":3.7}}
    assert client.post("/api/sharing", json=grant).status_code == 503
    assert client.post("/api/sharing", json=grant, headers=other).status_code == 403
    assert client.post("/api/sharing", json=grant, headers=headers).is_success
    assert client.post("/api/sharing/local?command=START", headers=other).status_code == 409
    assert "Finance" in client.post("/api/sharing/local?command=START", headers=headers).json()["reply"]
    assert not client.get("/api/turns").json()["turns"]
    assert not store.db().execute("SELECT * FROM users").fetchall()
    assert client.delete("/api/sharing", headers=headers).is_success


def test_live_preferences_refresh_and_never_widen_budget(monkeypatch):
    import httpx
    client, receive = _private_client(monkeypatch)
    monkeypatch.setenv("WORKSPACE_BRIDGE_KEY", "k"*64)
    monkeypatch.setenv("WORKSPACE_API_ORIGIN", "http://127.0.0.1:18378")
    headers = {"X-Workspace-Key":"k"*64, "X-Workspace-Handle":"a"*64}
    prefs = {"owner":1, "keys":["countries","budget","fields","grades","intake","english"]}
    grant = {"code":receive("LINK","pair").splitlines()[-1], "consent":True,
             "preferences":prefs, "fields":{}}
    assert client.post("/api/sharing", json=grant).status_code == 403
    assert client.post("/api/sharing", json=grant, headers=headers).is_success
    info = {"fields":["Business Analytics"], "countries":["Hong Kong"], "budget":400000,
            "budget_currency":"HKD", "gpa":88, "gpa_scale":100, "ielts":7.5, "intake":"2027 Fall"}
    fees = {"hkust-msba":[415000,"HKD"], "hku-msc-ba":[468000,"HKD"], "polyu-msc-ba":[399000,"HKD"]}
    async def query(transport, request):
        assert request.url.path == "/api/v1/internal/preferences"
        assert json.loads(request.content) == prefs
        return httpx.Response(200, json={"profile":info, "fees":fees})
    monkeypatch.setattr(httpx.AsyncHTTPTransport,"handle_async_request",query)
    reply = receive("START","first")
    assert "Your shortlist" in reply and "88/100" in reply and "IELTS 7.5" in reply
    assert "HKD 400,000" in reply and "2027 Fall" in reply and "399,000" in reply
    assert "415,000" not in reply and "GPA?" not in reply and "budget not checked" in reply
    info["budget"] = 420000
    assert "415,000" in receive("START","changed")
    info.update(countries=["Singapore"],fields=["Business Analytics","Finance"])
    reply = receive("选校","third")
    assert "Singapore" in reply and "Hong Kong" not in reply and "Finance" in reply
    from advisor import sharing
    linked = sharing.read(user_id("+15551234567"))
    assert not set(linked.chat).intersection({"countries", "budget_usd", "gpa", "english_test", "intake"})
    info.pop("budget")
    info.pop("budget_currency")
    info.update(countries=["Hong Kong"], fields=["Business Analytics"])
    reply = receive("你好", "greeting")
    assert "468,000" in reply and "420,000" not in reply and "Your shortlist" in reply
    info.update(budget=400000, budget_currency="XYZ")
    assert "Could not read" in receive("START", "unsupported-currency")
    info.update(budget_currency="CNY", budget=355000)
    reply = receive("START", "foreign")
    assert "CNY 355,000" in reply and "415,000" in reply and "468,000" not in reply and "ECB" in reply
    info.update(countries=["Unknown Region"])
    assert "No matching" in receive("START", "unknown-region")
    info.update(countries=["UK"], fields=[])
    reply = receive("START", "missing")
    assert "study?" in reply and "GPA" not in reply and "budget" not in reply
    async def offline(transport, request):
        raise httpx.ConnectError("unavailable")
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", offline)
    assert "Could not read" in receive("START", "offline")
    assert not client.get("/api/turns").json()["turns"]
    assert "revoked" in receive("UNLINK","end")


async def test_reminder_loop_runs_without_external_cron(monkeypatch):
    calls = []

    async def run():
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("one failed run")
        return 2

    async def sleep(_seconds):
        if len(calls) >= 2:
            raise asyncio.CancelledError

    monkeypatch.setattr(main.reminders, "run", run)
    monkeypatch.setattr(main.asyncio, "sleep", sleep)
    with pytest.raises(asyncio.CancelledError):
        await main._reminder_loop()
    assert len(calls) == 2  # a failed run does not stop the next one


# ---- v6: review by @dexing (over-budget results, unknown tuition, fewer than 5) ----

def test_shortlist_never_shows_a_program_over_budget():
    from advisor.profile import Profile
    for field, country, budget in [("Data Science", "UK", 45000), ("Computer Science", "USA", 50000),
                                   ("Finance", "Australia", 30000), ("Business Analytics", "Hong Kong", 40000)]:
        profile = Profile(target_field=field, countries=[country], gpa=3.5, budget_usd=budget)
        for p, _ in catalog.shortlist(profile, k=50):
            cost = p.tuition_usd if p.tuition_usd is not None else catalog.fee_floor_usd(p)
            assert cost is None or cost <= budget, (p.slug, cost)


def test_fee_floor_reads_official_fee_text():
    from types import SimpleNamespace as P
    assert round(catalog.fee_floor_usd(P(tuition_original="£40,730/年", country="UK"))) == 52432
    assert catalog.fee_floor_usd(P(tuition_original="AUD $60,952/年", country="Australia")) < 60952
    assert catalog.fee_floor_usd(P(tuition_original="Range: $26,140–$31,480", country="USA")) == 26140
    assert catalog.fee_floor_usd(P(tuition_original="NZ$40,000", country="New Zealand")) is None
    assert catalog.fee_floor_usd(P(tuition_original="Per-credit rate; 42 credits", country="USA")) is None


async def test_shortlist_explains_budget_check_and_short_lists():
    store.upsert_user("u_v6", "web")
    reply = "\n".join((await brain.respond("u_v6", "computer science in Canada, CS major, GPA 3.4, budget $50k")).bubbles)
    assert "unverified" not in reply and "budget not checked" in reply
    assert "None of these publish a tuition total" in reply
    assert "Only 4 Computer Science programs in Canada match" in reply and "not 5" in reply
    detail = (await brain.respond("u_v6", "1")).bubbles[0]
    assert "💰 tuition not published on the program page" in detail


async def test_model_answers_never_quote_fees(monkeypatch):
    async def fake(system, messages):
        return {"profile": {}, "intent": "general_question", "answer": "Waterloo is about $53k, a good pick."}
    monkeypatch.setattr(brain.llm, "chat_json", fake)
    store.upsert_user("u_money", "web")
    reply = (await brain.respond("u_money", "is waterloo cheap?")).bubbles[0]
    assert "53" not in reply
    assert brain._states_money("costs CAD 30,000") and not brain._states_money("Apply by Jan 15 with 3 letters")


# ---- v7: courses in program details ----

def test_curriculum_comes_only_from_sourced_rows():
    c = catalog.curriculum("duke-mids")
    assert c and c.credits == "42 credits" and c.source_url.startswith("https://")
    assert "Modeling and Representation of Data (IDS 702)" in c.core and c.capstone
    assert catalog.curriculum("no-such-program") is None


def test_program_details_show_courses():
    detail = brain.format_program(catalog.by_slug("utaustin-msba"))
    assert "📚" in detail and "core: " in detail and "electives: " in detail and "capstone: " in detail
    assert "(+" in detail  # long lists are cut, with a count of the rest
    assert all(len(line) <= 220 for line in detail.splitlines())
    without = brain.format_program(catalog.by_slug("cmu-mscf"))
    assert "course list not on file" in without and "core:" not in without  # no course page, no course claims


async def test_shortlist_points_to_courses():
    store.upsert_user("u_v7", "web")
    bubbles = (await brain.respond("u_v7", "data science in the US, econ major, GPA 3.5, budget $90k")).bubbles
    assert "for courses, fees and deadlines" in bubbles[-1]


def test_rates_recorded_as_percentages_are_read_as_shares():
    assert catalog.by_slug("bu-ms-ba").employed_rate == 0.96
    assert all(p.employed_rate is None or 0 <= p.employed_rate <= 1 for p in catalog.all_programs())
    assert all(p.acceptance_rate is None or 0 <= p.acceptance_rate <= 1 for p in catalog.all_programs())
    assert "96% employed" in brain.format_program(catalog.by_slug("bu-ms-ba"))


@pytest.mark.parametrize("text,slug", [
    ("tell me about Boston University MS in Business Analytics", "bu-ms-ba"),
    ("tell me about BU business analytics", "bu-ms-ba"),
    ("tell me about CMU MSCF", "cmu-mscf"),
    ("tell me about MSCF", "cmu-mscf"),
    ("HKU MSc in Finance", "hku-mfin"),
    ("is LSE finance any good", "lse-msc-finance"),
    ("LSE finance and private equity", "lse-msc-fin-pe"),
    ("UBC data science", "ubc-mds"),
    ("how about nyu stern msba", "nyu-msba"),
    ("what about Boston College finance", "bc-msf"),
])
def test_find_by_name_picks_the_named_school(text, slug):
    assert catalog.find_by_name(text).slug == slug


@pytest.mark.parametrize("text", [
    "tell me about Columbia MS Data Science",  # Columbia has no such program on file: not UBC's, not its CS
    "harvard data science",
    "tell me about BU",  # "me" must not match bu-ms-me
    "I want to study data science in the US",
    "is the hong kong one good",
])
def test_find_by_name_says_nothing_rather_than_guess(text):
    assert catalog.find_by_name(text) is None


def test_school_aliases_do_not_spill_into_other_schools():
    assert catalog.find_school("HKU finance") == ["The University of Hong Kong", "University of Hong Kong"]
    assert catalog.find_school("penn state data science") == ["Pennsylvania State University"]
    assert catalog.find_school("tell me about Columbia") == ["Columbia University"]
    assert catalog.find_school("any new programs with science") == []


async def test_named_school_without_that_program_lists_what_it_has(monkeypatch):
    async def fake(*_a, **_k):
        return {"intent": "program_question", "program": "Columbia MS Data Science", "profile": {}}
    monkeypatch.setattr(brain.llm, "chat_json", fake)
    store.upsert_user("u_v8", "web")
    reply = (await brain.respond("u_v8", "tell me about Columbia MS Data Science")).bubbles[0]
    assert reply.startswith("I couldn't match that to one program at Columbia University")
    listed = reply.split("\n")[1:-1]
    assert listed[0] == "• MS in Computer Science"  # closest to what was asked comes first
    assert len(listed) == 7 and listed[-1].startswith("+")  # 6 shown, then a count of the rest
    assert not any("Data Science" in line for line in listed)  # never claims a program it doesn't have


@pytest.mark.parametrize("text,major", [
    ("I want to study in the US", None),
    ("I want to study data science in the US", None),
    ("I studied economics in China", "Economics"),
    ("my major is statistics and i have gpa 3.7", "Statistics"),
    ("I want to study finance, I majored in physics", "Physics"),
])
def test_major_is_not_the_destination(text, major):
    assert extract(text).get("undergrad_major") == major


async def test_asking_about_a_named_program_works_without_the_model():
    store.upsert_user("u_v8b", "web")
    reply = (await brain.respond("u_v8b", "tell me about Boston University MS in Business Analytics")).bubbles[0]
    assert "Boston University" in reply and "MS in Business Analytics" in reply


# ---- v9: web chat -> iMessage handoff ----

def test_handoff_code_only_in_a_start_message():
    from advisor import handoff
    assert handoff.code_in("START k7m2qx9p") == "K7M2QX9P"
    assert handoff.code_in("  start K7M2QX9P ") == "K7M2QX9P"
    assert handoff.code_in("START") is None
    assert handoff.code_in("START FINANCE") is None  # a word, not a code
    assert handoff.code_in("START K7M2QX9P please") is None
    assert handoff.code_in("START K0M2QX9P") is None  # 0 is never in a code
    codes = [handoff.issue(f"web_{i}") for i in range(200)]
    assert all(handoff.code_in(f"START {c}") == c for c in codes)  # every issued code is recognised


async def test_web_list_moves_to_imessage_once(monkeypatch):
    from dataclasses import replace
    from advisor import handoff
    monkeypatch.setattr(main, "settings", replace(settings, linq_phone="+14155550000"))
    sent = []

    async def fake_send(self, chat_id, bubbles):
        sent.append(list(bubbles))
        return bubbles

    async def fake_typing(self, chat_id):
        return None

    async def no_ping(sender):
        return None
    monkeypatch.setattr(main.LinqClient, "send_bubbles", fake_send)
    monkeypatch.setattr(main.LinqClient, "typing", fake_typing)
    monkeypatch.setattr(main.telemetry, "ping_user", no_ping)

    web = TestClient(main.app)
    first = web.post("/api/brain", json={"text": "START"}).json()
    assert first["handoff"] is None  # nothing to move yet
    data = web.post("/api/brain", json={"text": "data science in the US, econ major, GPA 3.5, budget $90k",
                                        "session": first["session"]}).json()
    code = data["handoff"]["code"]
    assert data["handoff"]["sms"] == f"sms:+14155550000?&body=START%20{code}"
    web_list = json.loads(store.get_user("web_" + first["session"])["profile"])["shortlist"]

    inbound = {"event_id": "h1", "chat_id": "c9", "sender": "+15550002222", "direct": True,
               "text": f"START {code}", "received_at": time.monotonic()}
    await main.handle_inbound(inbound)
    bubbles = [b for batch in sent for b in batch]
    assert bubbles[0].startswith("Picked up your list from the web ✅")
    assert any(b.startswith("Your shortlist") for b in bubbles)
    uid = user_id("+15550002222")
    assert json.loads(store.get_user(uid)["profile"])["shortlist"] == web_list
    mirror = json.dumps(web.get("/api/turns").json())
    assert code not in mirror and "list from the web" in mirror
    assert code not in json.dumps([dict(r) for r in store.db().execute("SELECT text FROM turns")])

    sent.clear()  # single use
    await main.handle_inbound({**inbound, "event_id": "h2"})
    assert "expired or was already used" in sent[0][0]


async def test_handoff_works_without_a_group_flag(monkeypatch):
    from advisor import handoff
    store.upsert_user("web_x", "web")
    store.save_profile("web_x", {"target_field": "Quantitative Finance", "countries": ["USA"], "gpa": 3.8})
    code = handoff.issue("web_x")
    sent = []

    async def fake_send(self, chat_id, bubbles):
        sent.append(list(bubbles))
        return bubbles

    async def nothing(*_a):
        return None
    monkeypatch.setattr(main.LinqClient, "send_bubbles", fake_send)
    monkeypatch.setattr(main.LinqClient, "typing", nothing)
    monkeypatch.setattr(main.telemetry, "ping_user", nothing)
    event = inbound(f"START {code}"); del event["data"]["chat"]["is_group"]  # some events omit the flag
    await main.handle_inbound(parse_inbound(event))
    assert sent[0][0].startswith("Picked up your list from the web")
    group = inbound(f"START {code}"); group["data"]["chat"]["is_group"] = True
    assert parse_inbound(group) is None  # group chats never reach the handoff


async def test_web_remind_points_to_imessage():
    store.upsert_user("web_r", "web")
    await brain.respond("web_r", "quant finance in the US, math major, GPA 3.8")
    reply = (await brain.respond("web_r", "REMIND")).bubbles[0]
    assert reply == brain.WEB_REMIND and not store.watchlist("web_r")
