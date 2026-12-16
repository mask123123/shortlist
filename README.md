# Shortlist

**Find master's programs, draft a statement and track applications across Web, Mac, mobile and iMessage.**

Text `START` and share your background to get a reach, target and safety list. Open the signed-in workspace to compare
programs, save a PS or SOP and review an application form. If you choose to link iMessage,
the advisor can use your saved preferences and check the progress of selected applications.

[Public advisor](https://shortlist-production-646f479d.up.railway.app/) ·
[Try the guest workspace](https://shortlist-production-646f479d.up.railway.app/workspace/) ·
[Local setup](#shortlist-web-app--local-beta) · [Railway deployment](deploy/railway.md)

Built for Merry Shipmas 2026 · Linq One Text Away · Nebius Token Factory

## Where to start

| Surface | What you can do | Where the data lives |
| --- | --- | --- |
| Web workspace | Create an account by invitation, edit your profile, compare programs, save essay versions and review a practice application. | The workspace API stores account records. Original files stay on the importing device. |
| Mac app · Electron | Use the Web workspace in a desktop window. For supported programs, open an isolated school browser and review fields before filling them. | The connected build shares records with the selected Web service. The standalone build has its own database. |
| Mobile app · Expo / React Native | Sign in after onboarding, save programs, update stages and tasks, check deadlines and offers, and see what the advisor can read. | Uses the same Web service. Pull to refresh or return to the foreground to see changes. |
| iMessage · Linq | Get recommendations, inspect programs and request deadline reminders. After pairing, text `STATUS` or `进度` for shared stages. | The advisor stores conversation state and encrypted sharing grants separately. |
| Guest Web | Try a sample applicant or create a browser-only private profile. | Separate from the signed-in account. The optional private-profile connection shares a snapshot. |

The [client implementation in PR #7](https://github.com/mask123123/shortlist/pull/7) includes Mac,
iOS and Android source and build instructions. The demo form stops at review. For a real application,
check the school's rules, complete required declarations yourself and verify submission with the school.
Changing a tracking stage never submits a form.

## How the services connect

```mermaid
flowchart TD
    Browser[Web browser] --> Web[Next.js workspace]
    Mac[Connected Mac app] --> Web
    Mobile[iOS and Android] --> Web
    Web -->|/api/v1| API[Workspace API · FastAPI]
    API --> Records[(PostgreSQL)]
    Scheduler[Daily scheduler] --> Records
    Messages[iMessage] <--> Linq[Linq]
    Linq <-->|Webhook and replies| Advisor[FastAPI advisor]
    Advisor --> State[(Advisor SQLite)]
    API <-->|Consent and scoped reads| Advisor
    API --> Catalog[(Program catalog)]
    Advisor --> Catalog
    Advisor -->|Unlinked chat| Nebius[Nebius Token Factory]
    API -->|Writing feedback| Nebius
```

The diagram shows the production design. The local launcher uses SQLite for workspace records.
Each service reads the program catalog by stable program ID. A shared catalog does not link identities.

### Pair once, then check a change

1. In a direct iMessage conversation, text `LINK`. Enter the one-time code within ten minutes
   under **Settings → iMessage advisor** on Web or Mac.
2. Select the preferences to share. For example, authorize regions and the tuition limit.
   Select up to five applications and opt into live progress if desired. Confirm your choices.
3. Change and save the budget in the workspace. Text `START` to use the new value.
   Update a stage on mobile and text `STATUS` to see it. With snapshot sharing, the advisor
   shows the last approved stages until you share again.
4. Disconnect in Settings or text `UNLINK` to revoke access. A new grant replaces the old one.

The advisor reads approved values on request. Chat edits stay in the conversation.
The signed-in bridge excludes essays, attachments, contact details and session cookies.
Linked conversations bypass the public activity feed and model calls.

### Connect a client to a deployed workspace

Use the **signed-in Web HTTPS origin** for all three clients. The advisor homepage, its
`/workspace/` guest page and the private API have different roles. Sign in to the same
account on each device. Local test accounts, files and pairing codes do not migrate to production.

| Client | Select the service |
| --- | --- |
| Browser | Open the deployed Web origin and sign in. |
| Mac | The local connected build defaults to `http://127.0.0.1:18377/`. Quit the app first, then use the launch example below for a single session. |
| iOS / Android | Set `EXPO_PUBLIC_API_ORIGIN` to the same Web origin before bundling. Use HTTPS on physical devices. |

```sh
# Replace the example origin with your trusted, deployed Web service.
SHORTLIST_URL=https://workspace.example.org "$HOME/Applications/Shortlist.app/Contents/MacOS/Shortlist"
```

Merging source code leaves installed apps and their default addresses unchanged.
To verify a deployment, check `/api/health` on the advisor and `/api/v1/health` on Web,
then sign in and perform the pairing test above. The advisor's `linq` flag checks for a configured
API key. Only an end-to-end message test verifies delivery and access to the correct account.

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

Run these commands from the repository root with uv, Node.js 24 and npm. Leave Linq credentials unset for a local simulation.

```sh
uv sync
(cd app/server && uv venv --python 3.12 && uv pip install -r requirements.txt)
(cd app/web && npm ci && npm run build)
.venv/bin/python scripts/shortlist_local.py
```

Open [Shortlist](http://127.0.0.1:18377/) and create a test account using the local invite
in `var/shortlist/invite.txt`. The [local advisor](http://127.0.0.1:8017/) requires no sign-in.
The launcher binds the three processes to loopback. Stop with Ctrl-C. Rebuild after web changes.
Do not publish the invite, private databases, keys, request bodies or logs. Use fictional records.
This setup does not change the public Docker deployment.

1. In Find programs, add a program to Applications. In Writing workspace, create an empty PS or SOP
   and link it to the application. Start from profile builds an editable English template. Confirm
   the source of any course, edit the draft and save a version.
2. Application browser → Demo prefill loads a saved PS/SOP for that program and checks
   for missing fields. Changes in this dialog are temporary. No school receives the form.
3. Settings stores the interface language on this device. Enabling Nebius requires a server-side
   `NEBIUS_API_KEY`. The default model is `openai/gpt-oss-120b`. The writing assistant asks for
   consent per check and sends only built-in feedback and questions. It reports request latency and
   completion tokens per elapsed second when usage is available. Missing keys leave local rules active.
4. In Settings → iMessage advisor, use the local LINK, START and STATUS buttons to try the
   [pairing flow](#pair-once-then-check-a-change). The simulator uses a separate database.
   It sends no messages and reports no Linq users or public activity. For live sharing you can choose
   regions, study fields, tuition cap and currency, undergraduate major, grades, English scores and intake.
   Matching uses total tuition where available. Cross-currency comparisons use a fixed
   [ECB reference snapshot](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)
   from 14 December 2026. Unknown totals appear last and need checking. Only a confirmed 4-point
   GPA is used for grade tiers when reading the saved profile.

### Service configuration

Use the [Railway guide](deploy/railway.md) for the exact variables, private network addresses,
database migrations and rollback steps. Set `WORKSPACE_URL` on the advisor to direct the homepage to
the signed-in Web app. Keep the guest page accessible at `/workspace/`.

- Web forwards requests to `API_ORIGIN`. Web and the API share `AUTH_PROXY_KEY` for authentication traffic.
- The API uses `ADVISOR_ORIGIN` to manage grants. The advisor uses `WORKSPACE_API_ORIGIN` to
  read approved data. Both services use a separate `WORKSPACE_BRIDGE_KEY`.
- The advisor also needs a persistent `APP_HASH_SECRET`, a distinct `PROFILE_SHARE_KEY` and a
  signed Linq webhook. Disable local pairing in production. Keep secrets out of browser and mobile builds.
- Run `python -m scheduler` as a separate worker for workspace schedules on PostgreSQL.
  The advisor's deadline reminders use the separate daily HTTP job described below.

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

### Optional iMessage snapshot for a private guest profile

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

## Open models and the program catalog

The advisor sends model requests to `https://api.tokenfactory.nebius.com/v1` through the OpenAI SDK
([`llm.py`](src/advisor/llm.py), configured in [`config.py`](src/advisor/config.py) from `NEBIUS_BASE_URL`,
`NEBIUS_API_KEY`, `NEBIUS_MODEL_ID`). Two open-weight models, each where it fits:

| Loop | Model | Why | Measured |
|---|---|---|---|
| Unlinked iMessage interpretation | `openai/gpt-oss-120b` | One JSON call reads the student's profile and intent; speed is the UX | ~1.0–1.3 s per call, ~220–300 tok/s |
| Building the first catalog (80 programs) from official program pages (batch) | `Qwen/Qwen3-30B-A3B-Instruct-2507` | Accurate structured extraction of deadlines, tuition, requirements | 35 pages, avg 5.2 s, 74 tok/s |

The catalog is offline data, not part of the reply loop. The QS-top-100 expansion (Dec 13) was extracted offline by
Claude agents from the same saved official-page text, with the same prompt and the same validation (`ingest prepare` /
`assemble`, below). About 120 programs on sites that block bots were entered by hand from the official pages.
Linked matching uses rules. The statement starter builds an editable template in the client.
The signed-in writing assistant offers optional model feedback with consent.

Live proof, all from real calls (nothing hardcoded):

- `GET /api/runtime` returns the last call's model, latency and tok/s, plus `imessage_replies`: the median
  end-to-end time from a text arriving at the webhook to the first reply bubble being accepted by Linq, and the
  share under 2 s, over the last 50 AI-generated iMessage replies.
- The companion page shows both as badges; `POST /api/brain` returns `runtime` with each web reply.

## Layout

| Path | Responsibility |
|---|---|
| `app/desktop/` | Electron shell, local startup, sandboxed school windows and Mac packaging |
| `app/mobile/` | Expo client, bilingual screens, session handling and advisor status |
| `app/web/` | Next.js workspace, document and application views, API proxy |
| `app/server/` | FastAPI accounts, profile, programs, applications, writing, tasks and migrations |
| `app/server/scheduler.py` | Daily briefings and favorite deadline checks |
| `app/server/advisor_bridge.py` | Authenticated sharing, revocation and scoped reads from the workspace |
| `src/advisor/sharing.py` | Direct-chat pairing, encrypted grants and progress replies |
| `scripts/shortlist_local.py` | Start Web, API and advisor together for local testing |
| `deploy/railway.md` | Service topology, required variables, verification and rollback |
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

## Run the advisor alone

```bash
cp .env.example .env          # fill what you have; everything is optional locally
uv sync
uv run pytest -q
uv run uvicorn advisor.main:app --reload
```

Open [the local advisor](http://localhost:8000) and use “Try it here”.

## Deploy the public advisor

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
