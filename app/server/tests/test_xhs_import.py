"""Synthetic notes only. No platform or external network access required."""

import json

from test_workspace import client, signup

NOTE = dict(
    slug="hkust-msba",
    intake=2027,
    kind="offer",
    month="2024-03",
    url="https://www.xiaohongshu.com/explore/demo",
)
SOURCE = "community/xhs/source?intake=2027"
IMPORT = "community/xhs/import"


def test_import_is_personal_idempotent_and_never_changes_self_reports(client):
    assert client.post(IMPORT, json={"notes": [NOTE]}).status_code == 401
    for i in range(3):
        signup(client, f"owner{i}")
        assert client.get("community").json()["mine"] == []
        same = dict(NOTE, url="https://xiaohongshu.com/discovery/item/demo/?token=secret#id")
        short = dict(NOTE, url="https://www.xhslink.com/a/demo?x=private", kind="interview")
        body = {"notes": [same, NOTE, short]}
        assert client.post(IMPORT, json=body).json() == {"saved": 2, "duplicates": 1}
        duplicate = {"notes": [dict(NOTE, month="2024-05")]}
        assert client.post(IMPORT, json=duplicate).json() == {"saved": 0, "duplicates": 1}
        result = client.get("community").json()
        assert not result["groups"]
        assert {n["url"] for n in result["mine"]} == {NOTE["url"], "https://xhslink.com/a/demo"}
        for item in result["mine"]:
            assert item["source"] == "xiaohongshu" and item["share"] is False
            assert item["month"] == "2024-03"
        assert client.get("applications").json() == []


def test_invalid_batch_never_partially_writes_or_returns_private_fields(client):
    signup(client)
    for invalid in [
        {"url": "https://www.xiaohongshu.com/user/profile/demo"},
        {"url": "https://xhslink.com.attacker.example/a/demo"},
        {"url": "https://xhslink.com@attacker.example/a/demo"},
        {"url": "https://www.xiaohongshu.com/explore/demo/../profile"},
        {"url": "https://xhslink.com/a/demo%2fprivate"},
        {"url": "http://xhslink.com/a/demo"},
        {"kind": "future"},
        {"month": "2099-02"},
        {"slug": "unknown-study"},
        {"source": "self"},
        {"share": True},
        {"text": "private-body"},
    ]:
        res = client.post(IMPORT, json={"notes": [NOTE, dict(NOTE, **invalid)]})
        assert res.status_code in (404, 422)
        assert "private-body" not in res.text
    for notes in [[], [NOTE] * 51]:
        assert client.post(IMPORT, json={"notes": notes}).status_code == 422
    assert client.get("community").json()["mine"] == []


def test_server_feed_is_opt_in_read_only_and_rejects_untrusted_fields(client, tmp_path, monkeypatch):
    monkeypatch.delenv("SHORTLIST_XHS_FEED_FILE", raising=False)
    assert client.get(SOURCE).status_code == 401
    signup(client)
    path = tmp_path / "authorized.json"
    path.write_text(json.dumps({"notes": [NOTE]}))
    assert client.get(SOURCE, params={"intake": 2027, "path": str(path)}).json() == {"configured": False, "notes": []}
    monkeypatch.setenv("SHORTLIST_XHS_FEED_FILE", str(path))
    assert client.get(SOURCE).json() == {"configured": True, "notes": [NOTE]}
    assert client.get("community/xhs/source?intake=2028").json()["notes"] == []
    for extra in [
        {"url": "https://xhslink.com/a/demo"},
        {"author": "private-author"},
        {"url": NOTE["url"] + "?token=secret"},
        {"slug": "unknown-slug"},
    ]:
        path.write_text(json.dumps({"notes": [NOTE, dict(NOTE, **extra)]}))
        res = client.get(SOURCE)
        assert res.status_code == 503
        assert not any(v in res.text for v in ["private-author", "secret", str(path)])
    path.write_text(" " * (256 * 1024 + 1))
    assert client.get(SOURCE).status_code == 503
    assert client.get("community").json()["mine"] == []
