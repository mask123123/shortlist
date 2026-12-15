# Shortlist: your AI admissions agent, by text

Text your background over iMessage and get a reach / target / safety list of master's programs, with real
deadlines, tuition, class profiles and official links. Text REMIND to get reminders before deadlines.
Built for Merry Shipmas 2026 (Linq · One Text Away).

## Deploying the signed-in app

Follow the [Railway setup and verification guide](deploy/railway.md) to connect the public advisor,
Next.js workspace, private API, daily scheduler and PostgreSQL. Merging the repository does not create Railway services.

## Shortlist clients

The [Mac app](app/desktop/README.md) connected build uses the same local service as the browser.
The [iOS and Android client](app/mobile/README.md) uses the same Web origin and account for
shortlists, tasks and application tracking. Manage sharing in the Mac or Web settings.
The advisor reads only the authorized preferences and application stages on request.

## Shortlist web app · local beta

The signed-in workspace lives in `app/web` and `app/server`. It shares the advisor's program IDs
and catalog. The 106 reviewed Hong Kong and Singapore records take precedence. Additional
catalog leads are unverified. Their historic dates never become automatic deadlines.
A link such as `/?program=cmu-mscf` opens the corresponding program after sign-in and onboarding.

Run the following from the repository root with uv, Node.js 22+ and npm.

```sh
uv sync
(cd app/server && uv venv --python 3.12 && uv pip install -r requirements.txt)
(cd app/web && npm ci && npm run build)
.venv/bin/python scripts/shortlist_local.py
```

Open [Shortlist](http://127.0.0.1:18377/) and create a test account using the local invite
in `var/shortlist/invite.txt`. The [advisor](http://127.0.0.1:8017/) remains public.
The launcher binds the three processes to loopback. Stop with Ctrl-C. Rebuild after web changes.
Do not publish the invite, private databases, keys, request bodies or logs. Use fictional records.
This setup does not change the public Docker deployment.

1. In Find programs, add a program to Applications. In Writing workspace, create an empty PS or SOP
   and link it to the application. Start from profile builds an editable English template. Confirm
   the source of any course, edit the draft and save a version.
2. Application browser → Demo prefill reads the most recent saved PS/SOP for that program and checks
   for missing fields. Changes in this dialog are temporary. No school receives the form.
3. Settings stores the interface language on this device. Enabling Nebius requires a server-side
   `NEBIUS_API_KEY`. The default model is `openai/gpt-oss-120b`. The writing assistant asks for
   consent per check and sends only built-in feedback and questions. It reports request latency and
   completion tokens per elapsed second when usage is available. Missing keys leave local rules active.
4. In Settings → iMessage advisor, LINK pairs a direct conversation. Choose which saved preferences
   the advisor can read on demand (regions, study fields, tuition cap and currency, undergraduate major,
   grades, English scores, intake). START uses the latest saved values, including edits made after pairing.
   Chat only changes the conversation. Existing snapshots need a new grant to enable live access.
   Choose up to five applications separately and confirm live progress for STATUS or 进度.
   A new grant replaces all previous selections. Disconnect or text UNLINK to revoke.
   Matching uses total tuition where available. Cross-currency comparisons use a fixed
   [ECB reference snapshot](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)
   from 14 December 2026. Unknown totals appear last and need checking. Only a confirmed 4-point
   GPA is used for grade tiers when reading the saved profile.
5. With no Linq key the launcher enables a separate local channel and database. Its LINK, START and
   STATUS buttons exercise the same encrypted grants and matching logic without sending messages,
   reporting Linq users or writing to the public mirror. Only the local launcher enables this channel.

For separate services set `WORKSPACE_URL` on the advisor to the public web app and
`WORKSPACE_API_ORIGIN` to the private application API. Set `ADVISOR_ORIGIN` for server traffic,
`ADVISOR_PUBLIC_URL` for browser links and an absolute read-only `CATALOG_DB` on the application API. Set `API_ORIGIN` on Next.js. Both Python services need the same
independent random `WORKSPACE_BRIDGE_KEY` of at least 32 characters. Keep internal traffic private,
use HTTPS and disable the local test channel. Use the Linq configuration below for real messages.
Progress queries return a program ID and stage. Preference queries return only approved profile fields
and public tuition totals. The advisor checks that the grant is still current before using the response.
The web app stores profiles and saved essay versions in its own database. This is separate from the
browser-only encrypted profile described below.

## Guest workspace and private profiles

Open `/workspace/` for the sample applicant or `/workspace/?private=1` for a blank private profile.
Both use the real catalog, editable local writing templates and a review-only application form.
The profile follows the sections visible on the NTU profile summary. Conditional questions, official
declarations and school-specific requirements need separate verification. There is no submission integration.

The private page requests the catalog with an empty filter object and matches locally. Saving the profile
encrypts the fields and CV text in IndexedDB under this site and browser. A 15-minute idle timeout locks
the page. Filters, drafts and document checks clear on lock or reload. Download an encrypted JSON backup
and keep its passphrase separately. Restore it in a browser with no existing profile at this origin.
Clearing site data removes the local copy. Lost passphrases cannot be recovered.

The browser uses [Web Crypto key derivation](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveKey)
with PBKDF2-SHA256, 600,000 iterations and a random 16-byte salt. Each save uses
[AES-256-GCM with a fresh 12-byte IV](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams).
The server never receives that key or passphrase. Treat an unlocked browser as sensitive.
Keep third-party scripts out of the private workspace and isolate its origin before production.

### Optional iMessage connection

Configure Linq credentials, a signed inbound webhook, a stable `APP_HASH_SECRET` of at least 32 characters,
and a separate 32-byte `PROFILE_SHARE_KEY` encoded as 64 hex characters. Generate each secret independently
with `python3 -c "import secrets; print(secrets.token_hex(32))"`. Keep keys outside the repository and database.
Use HTTPS, disable request-body capture and verify real direct-chat payloads and retention policies before release.

1. Send LINK in a private iMessage chat. Enter the one-time code in the unlocked workspace within 10 minutes.
2. Check the values to share and confirm. The allowed fields are major, matching GPA, first selected field
   and a manually reviewed CV summary. Free text can still disclose private information. Check it carefully.
3. START uses these defaults. CV returns the shared summary. Repeat LINK and grant again to replace the snapshot.
   UNLINK deletes the grant and private matching context. STOP also opts out. These actions cannot erase messages
   already delivered or previous device and database backups. Reminder subscriptions are managed separately.

The service can decrypt granted data for the sender using
[authenticated encryption](https://cryptography.io/en/latest/hazmat/primitives/aead/).
Linked matching uses rules. Pairing and linked replies bypass the public mirror, model and telemetry.
Ordinary unlinked messages can appear in the redacted public mirror. Never paste confidential data into the demo.
Run `uv run pytest -q` for signed mock webhooks. With local Playwright Chromium and WebKit installed and the
server on port 8017, run `python3 tests/private_browser.py` for isolated browser checks.

## How an unlinked message flows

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

## Runs on open models (Nebius Token Factory)

All inference goes to `https://api.tokenfactory.nebius.com/v1` through the OpenAI SDK
([`llm.py`](src/advisor/llm.py), configured in [`config.py`](src/advisor/config.py) from `NEBIUS_BASE_URL`,
`NEBIUS_API_KEY`, `NEBIUS_MODEL_ID`). Two open-weight models, each where it fits:

| Loop | Model | Why | Measured |
|---|---|---|---|
| Unlinked iMessage interpretation | `openai/gpt-oss-120b` | One JSON call reads the student's profile and intent; speed is the UX | ~1.0–1.3 s per call, ~220–300 tok/s |
| Building the first catalog (80 programs) from official program pages (batch) | `Qwen/Qwen3-30B-A3B-Instruct-2507` | Accurate structured extraction of deadlines, tuition, requirements | 35 pages, avg 5.2 s, 74 tok/s |

The catalog is offline data, not part of the reply loop. The QS-top-100 expansion (Dec 13) was extracted offline by
Claude agents from the same saved official-page text, with the same prompt and the same validation (`ingest prepare` /
`assemble`, below). About 120 programs on sites that block bots were entered by hand from the official pages.
Private matching and workspace drafts run without model calls.

Live proof, all from real calls (nothing hardcoded):

- `GET /api/runtime` returns the last call's model, latency and tok/s, plus `imessage_replies`: the median
  end-to-end time from a text arriving at the webhook to the first reply bubble being accepted by Linq, and the
  share under 2 s, over the last 50 AI-generated iMessage replies.
- The companion page shows both as badges; `POST /api/brain` returns `runtime` with each web reply.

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
2. `uv run python scripts/linq_subscribe.py https://YOUR-URL`: it saves the signing secret to `.env` and
   `var/webhook.env` (never printed); load it into your host, e.g. `railway variables --set "$(cat var/webhook.env)"`.
3. Set `LINQ_PHONE` so the Text START button works. Add a daily cron: `POST /api/jobs/reminders` with `Authorization: Bearer $JOBS_TOKEN`.

## Adding programs (any field)

Lists of programs live in `data/lists/<field>.csv` (school, program, field, country, official URL). Then:

```bash
uv run python -m advisor.ingest check data/lists/data_science.csv     # do the URLs open? (free)
uv run python -m advisor.ingest extract data/lists/data_science.csv   # LLM -> data/seed_data_science.json
python3 data/load_seed.py                                              # rebuild programs.db
```

Offline alternative with no LLM API calls: `ingest prepare <list>` saves each program's page text to
`var/extract/<list>/<slug>.txt`; an extractor (a person or an agent following `var/extract/PROMPT.txt`) writes
`<slug>.json` next to it; `ingest assemble <list>` validates those answers exactly like `extract` and writes the seed.
Hand-verified entries live in `data/seed_manual.json`, which is loaded last so it wins.

The extractor reads the official page plus up to 3 same-site pages (admissions, tuition, deadlines), keeps only
lines about dates, costs, tests and stats (~3k characters a page), and makes one LLM call per program. Values are
validated (dates in range, tuition plausible, GPA on 4.0) and stored with the quote they came from. Pages are
cached in `var/pages/`, so reruns are free. Sites that block bots (HTTP 403) are skipped, not worked around.

## Prior work disclosure

The 53 quantitative-finance programs in `data/` were collected from official sites before kickoff
(Dec 1–12, 2026). All application code was written during the event.
