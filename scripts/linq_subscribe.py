"""Point Linq's webhook at your deployed app. Run once after deploying.

    uv run python scripts/linq_subscribe.py https://your-app.example.com

Prints the signing secret: put it in LINQ_WEBHOOK_SECRET (server env), never in git.
"""
import json
import sys

import httpx

from advisor.config import settings

if len(sys.argv) != 2 or not sys.argv[1].startswith("https://"):
    sys.exit("usage: linq_subscribe.py https://your-public-url")
if not settings.linq_api_key:
    sys.exit("LINQ_API_KEY is not set in .env")

r = httpx.post(
    f"{settings.linq_base_url}/webhook-subscriptions",
    headers={"Authorization": f"Bearer {settings.linq_api_key}"},
    json={
        "target_url": sys.argv[1].rstrip("/") + "/webhooks/linq?version=2026-02-03",
        "subscribed_events": ["message.received"],
    },
    timeout=15,
)
print(r.status_code)
print(json.dumps(r.json(), indent=2))
