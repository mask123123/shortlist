"""Compare application-visible JSON bytes against FastAPI's normal list serializer."""

from pathlib import Path
from unittest.mock import patch
import os
import secrets
import sys

os.environ["DATABASE_URL"] = "sqlite://"
os.environ["INVITE_CODE"] = secrets.token_urlsafe(20)
os.environ["COOKIE_SECURE"] = "false"
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from fastapi.testclient import TestClient
from main import app


def check():
    with TestClient(app, base_url="http://testserver/api/v1/") as client:
        client.post(
            "auth/register",
            json={
                "email": "benchmark@example.com",
                "name": "Fixture",
                "password": secrets.token_hex(20),
                "invite_code": os.environ["INVITE_CODE"],
            },
        ).raise_for_status()
        client.put(
            "profile", json={"gpa": 3.3, "gpa_scale": 4, "fields": ["Finance"], "ielts": 6.5}
        ).raise_for_status()
        client.post("applications", json={"slug": "hku-mfin"}).raise_for_status()
        client.put("favorites/hku-mfin").raise_for_status()
        for verb, endpoint, payload in [
            ("GET", "programs", None),
            ("GET", "favorites", None),
            ("POST", "matches", {"profile": {"ielts": 7, "countries": ["Hong Kong"]}}),
        ]:
            with patch("programs.JSONResponse", lambda content: content):
                baseline = client.request(verb, endpoint, json=payload).raise_for_status()
            current = client.request(verb, endpoint, json=payload).raise_for_status()
            assert current.content == baseline.content
            assert current.headers["content-type"] == baseline.headers["content-type"]
            print(f"{verb} /{endpoint}: {len(current.content)} bytes, identical")


if __name__ == "__main__":
    check()
