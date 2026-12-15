"""The workspace reads catalog facts without a chat session or private application data."""

from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from advisor import catalog, main
from advisor.profile import Profile

client = TestClient(main.app)


def test_workspace_entry_and_assets():
    home = client.get("/")
    assert 'href="/workspace/"' in home.text and "body=START" in home.text
    page = client.get("/workspace/")
    assert page.status_code == 200 and "merryshipmas" not in page.text
    assert "frame-ancestors 'none'" in page.headers["content-security-policy"]
    assert "form-action 'none'" in page.headers["content-security-policy"]
    assert page.headers["referrer-policy"] == "no-referrer"
    for asset in ("workspace.js", "education.js", "profile.js", "vault.js", "workspace.css", "campus.webp"):
        assert client.get("/workspace/" + asset).status_code == 200


def test_workspace_filters_and_evidence():
    filters = {"field": "Data Science", "country": "UK", "budget": 60000, "gpa": 3.6}
    data = client.post("/api/programs", json=filters).json()
    assert filters["field"] in data["fields"] and filters["country"] in data["countries"]
    assert data["matches"]
    for row in data["matches"]:
        program = catalog.by_slug(row["slug"])
        assert program.field == "Data Science" and program.country == row["country"] == "UK"
        assert row["fit"] == catalog.tier(Profile(gpa=3.6), program)
        if row["tuition"] is not None:
            assert row["tuition"] <= 60000 and row["fees_url"] and row["fees_date"]
        if row["courses"]:
            assert row["courses_url"] and row["courses_date"]
    assert client.get("/api/turns").json()["turns"] == []


def test_catalog_without_preferences():
    rows = client.post("/api/programs", json={}).json()["matches"]
    assert len({row["slug"] for row in rows}) == len(catalog.all_programs())
    assert all(row["fit"] == "Fit unknown" for row in rows)
    assert any(row["courses"] and row["courses_url"] for row in rows)
    assert any(row["courses"] == [] and row["tuition"] is None for row in rows)
    assert client.post("/api/programs", json={"field": "Unknown field"}).json()["matches"] == []


@pytest.mark.parametrize("filters", [{"budget": 0}, {"budget": 1.25}, {"gpa": -1}, {"gpa": 4.1}])
def test_invalid_preferences(filters):
    assert client.post("/api/programs", json=filters).status_code == 422


def test_home_tracking_only_when_configured(monkeypatch):
    monkeypatch.setattr(main, "settings", replace(main.settings, ms_project_slug=""))
    assert "merryshipmas.com/u.js" not in client.get("/").text
    monkeypatch.setattr(main, "settings", replace(main.settings, ms_project_slug="example"))
    assert 'data-project="example"' in client.get("/").text


def test_parallel_home_requests_initialize_store_once(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from time import sleep

    from advisor import store

    connect = store.sqlite3.connect
    calls = []
    start = Barrier(2)

    def slow_connect(*args, **kwargs):
        calls.append(args[0])
        sleep(0.03)  # let both homepage reads reach db() during the cold start
        return connect(*args, **kwargs)

    def read(fn):
        start.wait()
        return fn()

    monkeypatch.setattr(store.sqlite3, "connect", slow_connect)
    with ThreadPoolExecutor(max_workers=2) as pool:
        turns, runtime = pool.map(read, [main.turns, main.runtime])
    assert calls == [store.settings.db_path]
    assert turns["turns"] == [] and runtime["last"] is None


def test_workspace_multiple_directions_and_destinations():
    fields = ["Computer Science", "Data Science", "Business Analytics"]
    countries = ["Hong Kong", "Singapore", "UK"]
    data = client.post("/api/programs", json={"field": fields, "country": countries, "budget": 70000}).json()
    expected = {p.slug for p in catalog.all_programs() if p.field in fields and p.country in countries
                and (p.tuition_usd is None or p.tuition_usd <= 70000)}
    assert {p["slug"] for p in data["matches"]} == expected
    assert len(data["matches"]) == len(expected)
    assert {p["field"] for p in data["matches"]} == set(fields)
    assert {p["country"] for p in data["matches"]} == set(countries)
    assert "Stanford University" in data["schools"]  # undergraduate choices are independent


def test_workspace_empty_selections_and_duplicates():
    rows = client.post("/api/programs", json={"field": [], "country": []}).json()["matches"]
    assert len(rows) == len(catalog.all_programs())
    for key, value in (("field", "Data Science"), ("country", "Singapore")):
        single = client.post("/api/programs", json={key: value}).json()
        multiple = client.post("/api/programs", json={key: [value, value]}).json()
        assert single == multiple
        assert client.post("/api/programs", json={key: ["x" * 81]}).status_code == 422
