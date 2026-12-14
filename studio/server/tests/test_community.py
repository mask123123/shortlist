from test_workspace import client, signup, application

base = dict(slug="hkust-msba", month="2026-09", intake=2027, kind="interview")


def test_privacy_threshold(client):
    for i in range(3):
        signup(client, f"user{i}")
        application(client, base["slug"])
        record = client.post("community", json={**base, "share": True}).json()
        assert client.post("community", json={**base, "share": True}).json() == record
        data = client.get("community").json()
        assert data["mine"] == [record]
        if i < 2:
            assert not data["groups"]
        else:
            assert data["groups"] == [
                dict(slug=base["slug"], month=base["month"], kind=base["kind"], count=3)
            ]
        if i == 0:
            first = record["id"]
    assert client.delete(f"community/{first}").status_code == 404
    client.post("community", json=base).raise_for_status()
    assert client.get("community").json()["groups"] == []
    assert client.delete("community/" + str(record["id"])).status_code == 200
    assert not client.get("community").json()["mine"]


def test_external_link_never_shared(client):
    signup(client)
    assert client.post("community", json={**base, "share": True}).status_code == 422
    ext = {**base, "url": "https://xhslink.com/a/demo?test=hidden", "source": "xiaohongshu"}
    assert client.post("community", json={**ext, "share": True}).status_code == 422
    assert (
        client.post("community", json={**ext, "url": "https://xhslink.com.example.com/post"}).status_code
        == 422
    )
    assert client.post("community", json=ext).json()["url"] == "https://xhslink.com/a/demo"
    signup(client, "stranger")
    assert client.get("community").json()["mine"] == []
