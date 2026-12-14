import base64
import hashlib
import hmac
import json
import time
from datetime import date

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
    store.upsert_user(uid, "web")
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
    monkeypatch.setattr(main.telemetry, "ping_user", unexpected)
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

    return client, receive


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
