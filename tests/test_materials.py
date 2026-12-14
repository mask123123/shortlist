"""Local-only document review must stay separate from the iMessage companion."""

import re

from fastapi.testclient import TestClient

from advisor.main import app


def test_materials_page_has_an_isolated_network_policy():
    client = TestClient(app)
    assert 'href="/materials"' in client.get("/").text
    page = client.get("/materials")
    assert page.status_code == 200
    directives = {part.strip() for part in page.headers["Content-Security-Policy"].split(";")}
    assert {
        "default-src 'none'", "connect-src 'none'", "script-src 'self'", "style-src 'self'",
        "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    } <= directives
    assert page.headers["Referrer-Policy"] == "no-referrer"
    assert page.headers["Cache-Control"] == "no-store"
    assert page.headers["X-Content-Type-Options"] == "nosniff"
    assert re.findall(r'(?:src|href)="([^"]+)"', page.text) == [
        "/materials.css", "/materials.mjs", "/", "/",
    ]
    assert page.text.count('type="file"') == 2
    assert "webkitdirectory" in page.text and "<form" not in page.text
    assert client.post("/materials", content=b"synthetic").status_code == 405


def test_materials_assets_are_static_and_name_only():
    client = TestClient(app)
    script = client.get("/materials.mjs")
    style = client.get("/materials.css")
    assert script.status_code == style.status_code == 200
    assert script.headers["Content-Type"].startswith("text/javascript")
    assert style.headers["Content-Type"].startswith("text/css")
    assert "file.webkitRelativePath" in script.text
    for token in (
        "merryshipmas", "/api/", "fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket",
        "localStorage", "sessionStorage", "indexedDB", "FileReader", ".arrayBuffer(",
        ".text(", ".stream(", "createObjectURL", "innerHTML", "document.cookie",
    ):
        assert token not in script.text
    assert "url(" not in style.text and "@import" not in style.text
