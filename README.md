# Shortlist: your AI admissions agent, by text

Text your background over iMessage and get a reach / target / safety list of master's programs, with real
deadlines, tuition, class profiles and official links. Text REMIND to get reminders before deadlines.
Built for Merry Shipmas 2026 (Linq · One Text Away).

## How a message flows

```
iMessage ──► Linq ──► POST /webhooks/linq ──► verify signature, dedupe event, 200 at once
                                │
                     background │  hash sender → u_xxx (no phone stored) · telemetry ping
                                ▼
                         brain.respond()
        1. commands      START · 1-5 · MORE · REMIND · RESET · HELP      (no LLM, instant)
        2. understand    profile.extract (rules)  +  llm.chat_json (one call, JSON)
        3. act           catalog.shortlist / by_slug: plain code over official data
        4. write         template bubbles; the LLM writes only free-form answers
                                │
                                ▼
                 Linq: typing… → send bubbles ──► iMessage
```

The LLM never states program facts: all numbers come from `data/programs.db`, which was collected from
official program sites, each value with its source link. Without an LLM key the bot runs on rules alone.

## Layout

| File | Job |
|---|---|
| `src/advisor/main.py` | HTTP routes: `/`, `/api/health`, `/webhooks/linq`, `/api/turns`, `/api/brain`, `/api/runtime`, `/api/jobs/reminders` |
| `src/advisor/brain.py` | Conversation logic and reply formatting |
| `src/advisor/profile.py` | Student profile and the rule-based extractor (fields, countries, GPA, tests, budget) |
| `src/advisor/catalog.py` | Program catalog and matching (filters, reach/target/safety, next deadline) |
| `src/advisor/llm.py` | OpenAI-compatible client (Nebius Token Factory by default) with latency logging |
| `src/advisor/linq.py` | Linq API: webhook verification, send, typing |
| `src/advisor/store.py` | SQLite: users, turns, watchlist, event dedupe, LLM call log |
| `src/advisor/privacy.py` | HMAC user IDs and redaction for the public mirror |
| `src/advisor/telemetry.py` | Merry Shipmas user counter (hashed IDs only) |
| `src/advisor/reminders.py` | Deadline reminders 14 and 3 days before |
| `src/advisor/static/index.html` | Companion page: Text START button, web demo, live mirror, model badge |
| `data/` | Catalog seeds (`seed_*.json`) → `load_seed.py` → `programs.db` |

## Run locally

```bash
cp .env.example .env          # fill what you have; everything is optional locally
uv sync
uv run pytest -q
uv run uvicorn advisor.main:app --reload
```

Open http://localhost:8000 and use "Try it here".

## Go live

1. Deploy (Dockerfile works on Railway, Render or Fly). Mount a volume at `/data` and set the `.env` values as env vars.
2. `uv run python scripts/linq_subscribe.py https://YOUR-URL` → put the printed secret in `LINQ_WEBHOOK_SECRET`.
3. Set `LINQ_PHONE` so the Text START button works. Add a daily cron: `POST /api/jobs/reminders` with `Authorization: Bearer $JOBS_TOKEN`.

## Adding programs (any field)

Lists of programs live in `data/lists/<field>.csv` (school, program, field, country, official URL). Then:

```bash
uv run python -m advisor.ingest check data/lists/data_science.csv     # do the URLs open? (free)
uv run python -m advisor.ingest extract data/lists/data_science.csv   # LLM -> data/seed_data_science.json
python3 data/load_seed.py                                              # rebuild programs.db
```

The extractor reads the official page plus up to 3 same-site pages (admissions, tuition, deadlines), keeps only
lines about dates, costs, tests and stats (~3k characters a page), and makes one LLM call per program. Values are
validated (dates in range, tuition plausible, GPA on 4.0) and stored with the quote they came from. Pages are
cached in `var/pages/`, so reruns are free. Sites that block bots (HTTP 403) are skipped, not worked around.

## Prior work disclosure

The 53 quantitative-finance programs in `data/` were collected from official sites before kickoff
(Dec 1–12, 2026). All application code was written during the event.
