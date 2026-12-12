"""Point Linq's webhook at your deployed app. Run once after deploying.

    uv run python scripts/linq_subscribe.py https://your-app.example.com

The signing secret is shown only once by Linq. This script never prints it: it writes it to
.env (LINQ_WEBHOOK_SECRET) and to var/webhook.env, ready to load into your host:

    railway variables --set "$(cat var/webhook.env)"
"""
import re
import sys

import httpx

from advisor.config import ROOT, settings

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
        **({"phone_numbers": [settings.linq_phone]} if settings.linq_phone else {}),
    },
    timeout=15,
)
data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
secret = data.pop("signing_secret", None)
print(r.status_code, {k: data.get(k) for k in ("id", "target_url", "subscribed_events", "phone_numbers")})
if not secret:
    sys.exit(f"no signing secret returned: {r.text[:300]}")

env = ROOT / ".env"
text = env.read_text()
line = f"LINQ_WEBHOOK_SECRET={secret}"
text = re.sub(r"(?m)^LINQ_WEBHOOK_SECRET=.*$", line, text) if "LINQ_WEBHOOK_SECRET=" in text else text + "\n" + line + "\n"
env.write_text(text)
out = ROOT / "var" / "webhook.env"
out.parent.mkdir(exist_ok=True)
out.write_text(line)
out.chmod(0o600)
print("saved signing secret to .env and var/webhook.env (not printed)")
