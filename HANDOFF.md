# Shortlist — team handoff

Everything a teammate (or their coding agent) needs to pick up the work. Last updated **2026-12-16, day 5**
of the build week (site at **v7**; all submission gates done, not yet submitted). Keep this file current: add to the log at the bottom whenever you ship.

---

## 1. The competition

- **Event:** Merry Shipmas 2026, an online hackathon run by NERDCONF. Site: https://app.merryshipmas.com
  (sign in, then **Project**, **Feedback**, **Challenges** and **Team** in the bottom nav).
- **Build week:** Dec 12–19, 2026. **Submissions close Sat Dec 19, 23:59 Pacific** (= Dec 20, 07:59 GMT,
  = Dec 20, 15:59 Beijing time).
- **Teams:** solo or 2 people. Our team is full: @yukun (owner) and @gong (Yakou207 on GitHub, leads web/app).
- **Our entry:** Main challenge **Linq "One Text Away"** (USD 2,000: 1st 1,500, 2nd 500) + Power-up
  **Nebius "Run it on open models"** (Token Factory credits: 1st 1,000, 2nd 500). One more Power-up slot is free
  (Shelled AI or Luxor); not added. The Main can still be switched until the deadline, but don't.
- **Scoring (as we understand it):**
  - progress, i.e. versions shipped on the site: 40%;
  - it works: 20%;
  - real users: 20%;
  - memorable: 20%.

  **Shipping small versions often and logging each one counts most.**
- Each challenge has a **Playbook →** button on the Challenges page (Linq, Nebius, Fetch.ai, Shelled AI, Luxor):
  read the Linq and Nebius ones. The key rules from them are summarised in section 3.
- The organizers also run a Merry Shipmas MCP server (https://app.merryshipmas.com/mcp) with an `ms_next_step`
  tool that tells you the next required step; connecting a coding agent to it is optional.
- Help channels are on Alook (the event community, linked in the site header), e.g. `#help-nebius`.

### Gates still open before we can submit
The submit page (Project → **Final submission**) now says **"All checked"** (Dec 16, after v6). The table below
is the Dec 15 status, kept for history. **Submit is now possible: only press it when both of us agree.**
Status as of 2026-12-15:

| Requirement | Status |
|---|---|
| 2 qualifying reviews **given** by us (≥45 s testing + ≥80 chars) | **2/2 done** |
| 2 reviews **received** from other builders | **1/2**: need 1 more from a different builder, outside our team |
| 1 **linked change**: ship a version that fixes something a reviewer said, and pick that review in the ship form | **0/1** |
| Submission form: "What it does" ✅, "Live link" ✅ | done |
| **"What Feedback taught you" (≥40 chars)** | **missing** |
| **Nebius · Code repository** (public GitHub repo showing Token Factory use) | **missing on the submit page**: paste `https://github.com/mask123123/shortlist` |
| Optional: 60-second video, traction | not done |

The submit page also has **Version for final judges**, now showing **v5**. Near the deadline, pin a known-good
version if the latest is shaky. **Don't press the final submit button** until the gates are done and both of us agree.
Submissions close **Sun Dec 20, 07:59 GMT**.

Use **Feedback → Copy review link** to get reviews. Only pick a review in the ship form ("Which review did you
address?") when the version really fixes what that reviewer said (v2–v5 were not linked), so the linked change is genuine.

---

## 2. The product

**Shortlist: your AI admissions agent, by text.** It works like a study-abroad agency (留学中介), done by AI, for
master's programs in any field. A student texts their background over iMessage. Shortlist replies in about 1–2 s
with a reach / target / safety list of programs, each with:
- the next real deadline;
- tuition;
- class profile, when published;
- the official link.

It can also:
- show details for a program (reply 1–5);
- show more options (MORE);
- watch the shortlist and text reminders 14 and 3 days before each deadline (REMIND).

- **Text it:** send `START` to **+1 (415) 294-6302** (Linq number, iMessage).
- **Live companion page:** https://shortlist-production-646f479d.up.railway.app. It has:
  - the "Text START" button;
  - "No iPhone? Try it here", a web chat that uses the same brain;
  - a live, redacted mirror of the last 5 iMessage turns;
  - live Nebius badges.
- **Repo:** https://github.com/mask123123/shortlist (public; required by Nebius).

### Core design rule
**The LLM never states program facts.** It does one JSON call per message to read the student's
profile and intent. Every number shown (deadlines, tuition, GPA, rates) comes from `data/programs.db`, which
was built from official program websites with the source quote kept. If the LLM is down or unset, the bot still
works on rules alone. This is how we avoid the "thin Q&A wrapper" disqualifier and hallucinated facts.

### Honest gaps (say "I don't have verified X" rather than guess)
- Catalog covers 974 programs in 20 STEM and business fields at QS 2027 top-100 universities outside mainland
  China (plus the original quant list). Fields outside those 20 get an honest "not covered yet" reply.
  Many pages state no year for their deadlines; those programs show "check site" instead of a guessed date.
- UK/HK schools don't publish class GPAs, so their tier is **estimated** and marked `≈`. The estimate uses the
  published entry requirement (First ≈ 3.8, 2:1 ≈ 3.55, 2:2 ≈ 3.25, "GPA ≥ X" → X + 0.25) and a hand-made
  school-selectivity table in `catalog.py` (top ≈ 3.8, strong ≈ 3.6, other 3.4), taking the higher of the two.
  The selectivity table is our judgement, not official data, and the UI says it's an estimate.
- About 1 in 10 auto-extracted values were wrong in review. The bad ones found were fixed by hand; each
  fix has a note "manual review 2026-12-12: removed a wrong value".
- 14 program URLs in the lists return 404 (outdated) and 8 sites block bots (403). The 403 sites are skipped on
  purpose (see the rules).
- "Live lookup" of programs not in the catalog is **not built** (needs a search API).

---

## 3. Rules we follow (hard constraints; breaking these can disqualify us)

1. **No synthetic telemetry or fake users.** The Merry Shipmas user counter (`telemetry.py`) only fires for
   real inbound iMessages. Never send test pings, never script fake senders, never seed fake turns into the
   mirror. The web "Try it here" chat is **not** counted and not shown in the mirror (only the `linq` channel is).
   The reply-time badge only counts real AI replies.
2. **No faked Nebius badges.** Model, latency and tok/s come from real API responses (`llm_calls` table), and
   reply times from real webhooks (`replies` table). Never hardcode them.
3. **Privacy.**
   - Phone numbers are never stored. Senders become `u_` + HMAC(APP_HASH_SECRET, phone).
   - The public mirror redacts emails, phone numbers, links and names in user messages.
   - The Merry Shipmas ID is computed exactly as their snippet does.
4. **Scraping etiquette.**
   - Only official program sites, with an honest user agent ("ShortlistBot").
   - **Never bypass 403 / Cloudflare / bot blocks.**
   - Never scrape login-gated sites (一亩三分地, 小红书, etc.). Reddit and GradCafe are off-limits too.
   - QuantNet's robots.txt says `ai-train=no`, so its Tracker data is not bulk-copied.
5. **Prior-work disclosure.** The 53 quant-finance programs were collected Dec 1–12 (before kickoff). This is
   disclosed in README and must be disclosed in the submission. All application code was written during the event.
6. **Linq specifics.**
   - Respect opt-out (STOP/UNSUBSCRIBE/…): the bot goes silent and never retries error 2024.
   - Users must text first (error 2008), hence the START button.
   - `/` and `/api/health` must return 200; no login wall.
7. **Secrets** never go into git, chat logs, screenshots or issues. They live in `.env` (local, git-ignored) and
   Railway Variables. Share them only through a one-time secret link or account invites, never plain WeChat/email.
8. Ask the project owner before spending money, changing accounts, or posting anything public on the site.

---

## 4. Accounts and access

| Service | What it's for | Owner | Teammate access |
|---|---|---|---|
| Merry Shipmas site | team, updates, feedback, submission | project owner | @gong has joined the team |
| GitHub `mask123123/shortlist` | code; Railway deploys from `main` | project owner | invited as collaborator, **write** (the max for a personal-account repo). Accept at github.com/mask123123/shortlist/invitations |
| Railway project `content-adventure` | hosting, env vars, logs | project owner (Trial plan) | invited as member. **Production secrets are readable in shortlist → Variables**, so nothing needs to be sent over chat |
| Linq (linqapp.com) | the iMessage number and API key | project owner | via the owner. The account also has a default sandbox webhook (`chat.created` → webhook.linqapp.com) that we leave alone |
| Nebius Token Factory | LLM API key, billing (~$5 balance, self-paid) | project owner | via the owner; check usage before large runs |

For local development, copy secrets from Railway Variables into your own `.env`, or ask the owner for a one-time
secret link. Never paste them into WeChat, email, issues or commits.

## 5. Architecture

```
iPhone ──iMessage──► Linq ──webhook──► Railway: FastAPI app (this repo, Dockerfile)
                                          │  verify Standard-Webhooks signature, dedupe event_id,
                                          │  answer 200 at once, handle in background
                                          ▼
                                    brain.respond()
                         commands (START/HELP/RESET/1-9/MORE/REMIND) → no LLM
                         else: rules extract + ONE Nebius JSON call (profile + intent)
                         → catalog.shortlist / by_slug over data/programs.db
                         → templated bubbles (LLM text only for free-form answers)
                                          │
                     Linq API: typing… then one message per bubble ──► iPhone
```

| Piece | Where |
|---|---|
| Hosting | Railway project "content-adventure", service `shortlist`, environment `production`, region iad. **Pushing to `main` auto-deploys.** A volume is mounted at `/data` (SQLite lives at `/data/advisor.db`, so it survives redeploys). |
| Public URL | `https://shortlist-production-646f479d.up.railway.app` |
| iMessage | Linq Partner API v3 (`https://api.linqapp.com/api/partner/v3`). The webhook subscription points to `/webhooks/linq?version=2026-02-03` for `message.received` on our number only. |
| LLM | Nebius Token Factory, `https://api.tokenfactory.nebius.com/v1`, OpenAI-compatible. Chat (hot path): `openai/gpt-oss-120b` (~1.0–1.3 s, ~200–300 tok/s). Catalog extraction (batch): `Qwen/Qwen3-30B-A3B-Instruct-2507`. **The account is pay-as-you-go with about $5 balance:** watch usage before big extraction runs. |
| Telemetry | `POST https://app.merryshipmas.com/api/v1/public/users`, header `X-MS-Ingest-Key`, body `{project_id, channel:"linq", hashed_person_id}` |

### Code map (`src/advisor/`)

| File | What it does |
|---|---|
| `main.py` | Routes. `GET /` companion page, `GET /api/health`, `POST /webhooks/linq`, `GET /api/turns` (5-turn redacted mirror), `POST /api/brain` (web chat), `GET /api/runtime` (Nebius badge data + iMessage reply timing), `POST /api/jobs/reminders` (Bearer `JOBS_TOKEN`). Opt-out handling. Times each reply from webhook receipt to first bubble accepted by Linq. |
| `brain.py` | Conversation logic: commands, merging rule + LLM profile, intents, formatting (shortlist / program details), honest gap messages, REMIND. `SYSTEM_PROMPT` lives here. New countries replace old ones unless the text says also/too/add/也/另外. |
| `profile.py` | `Profile` dataclass and the regex extractor: 17 fields incl. Chinese aliases, 10 countries, GPA on any scale (e.g. 88/100 → 4.0 scale), GRE, English test, budget. |
| `catalog.py` | Read-only program catalog (cached), next deadline, filters, `typical_gpa` estimate, `tier()` (Reach/Target/Safety), `shortlist(k=5)` with 2/2/1 quota. |
| `llm.py` | `chat_json()`: one JSON-mode call, no retries, returns None on any failure, logs latency + tok/s. |
| `linq.py` | Webhook signature check (HMAC-SHA256 over `id.timestamp.body`, 5-min replay window), inbound parsing (1:1 text only), send/typing. **Send payload is `{"message": {"parts": [{"type":"text","value":...}]}}`**: the docs' quickstart shape without `message` is rejected (error 1005). |
| `store.py` | SQLite tables: `users`, `turns`, `seen_events`, `watchlist`, `llm_calls`, `replies`. |
| `privacy.py` | HMAC user ids, Merry Shipmas id, redaction (`user=False` for bot text so official links stay). |
| `telemetry.py` | Fire-and-forget user ping. |
| `reminders.py` | Finds watchlist deadlines 14 and 3 days out and texts them (idempotent per date+window). |
| `ingest.py` | Catalog builder: `check` URLs, `extract` with the LLM, validate, write `data/seed_<field>.json`. |
| `static/index.html` | Companion page. |

Other: `data/schema.sql`, `data/load_seed.py` (seeds → `programs.db`), `data/lists/*.csv` (program lists to
ingest), `scripts/linq_subscribe.py` (creates the Linq webhook; writes the signing secret to `.env` and
`var/webhook.env`, never prints it), `tests/` (87 tests, all passing).

---

## 6. Getting set up

Network note for mainland China: GitHub, Railway, Linq, Nebius and merryshipmas.com may need a VPN to load reliably.

```bash
git clone https://github.com/mask123123/shortlist && cd shortlist
# install uv: https://docs.astral.sh/uv/  (Python 3.13 is fetched automatically)
uv sync
cp .env.example .env      # then fill in values from the project owner (shared securely)
uv run pytest -q          # 87 passed
uv run uvicorn advisor.main:app --reload    # http://localhost:8000 → "Try it here"
```

- Everything in `.env` is optional locally. Without `NEBIUS_API_KEY` the bot runs rules-only. Without Linq keys the
  web chat still works.
- Variable names: `NEBIUS_BASE_URL`, `NEBIUS_API_KEY`, `NEBIUS_MODEL_ID`, `INGEST_MODEL`, `LINQ_API_KEY`,
  `LINQ_WEBHOOK_SECRET`, `LINQ_PHONE`, `APP_HASH_SECRET`, `MS_PROJECT_ID`, `MS_PROJECT_SLUG`, `MS_INGEST_KEY`,
  `DB_PATH`, `CATALOG_DB`, `JOBS_TOKEN`. On Railway the LLM ones are set under their older aliases
  `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`, which still work.
- **Never** change `APP_HASH_SECRET` in production: it would re-key every user id.
- Railway CLI: `brew install railway`, `railway login`, `railway link` (project content-adventure → production →
  shortlist). Useful: `railway logs --service shortlist`, `railway variables`, `railway deployment list --service shortlist`.

### Working together
- **`main` deploys to production on every push.** Work on a branch, run `uv run pytest -q`, then merge.
  Tell each other before merging.
- Test end to end by texting the number from a real iPhone. Each real new sender counts as a real user,
  which is good. Never automate senders.
- After each shipped improvement: Project page → **Ship vN**. The form has three fields: public demo URL
  (prefilled with the companion page), **What changed?** (≤200 chars, the only text judges see) and an optional
  **Which review did you address?**. There is no separate "why it's better" field any more.

### Adding a field to the catalog
```bash
# 1. write data/lists/<field>.csv  (slug,school,program_name,degree,field,country,city,url; official URLs only)
uv run python -m advisor.ingest check   data/lists/<field>.csv   # free: which URLs open
uv run python -m advisor.ingest extract data/lists/<field>.csv   # Nebius Qwen → data/seed_<field>.json
# 2. review the JSON by hand: wrong scholarship/PhD deadlines and odd tuition are the usual errors
python3 data/load_seed.py                                         # rebuild data/programs.db
uv run pytest -q && git add data && git commit && git push        # deploys
```
Also add the field name and aliases to `FIELD_ALIASES` in `profile.py` if they're missing.

---

### Gotchas we already hit (save yourself the time)
- **Linq send payload** must be `{"message": {"parts": [...]}}`. Without the `message` wrapper Linq answers
  400 / error 1005 "at least one message part is required". There is a test for this (`test_linq_send_payload_shape`).
- **Linq webhook secret** is shown only once when the subscription is created. `scripts/linq_subscribe.py` writes it to
  `.env` and `var/webhook.env`. Load it with `railway variables --set "$(cat var/webhook.env)"`. If lost, delete the
  subscription and create a new one.
- **Site proof form wants E.164 numbers** (`+14152946302`, no spaces). With spaces it says "This proof doesn't look right".
- **Challenges page project dropdown** (top left) can show an empty draft called "New project". Power-up buttons are
  greyed out until it's set to **Shortlist**. Ignore the draft, don't fill it in.
- **Ship form**: after shipping, the page jumps to a "vN shipped!" view; use **Ship vN** on the project page for
  the next one. Versions are numbered automatically (v10 next).
- **Railway services** (Dec 16): `shortlist` (the advisor, public companion page), `web` (signed-in app,
  `web-production-03a264fa.up.railway.app`), `api` (private), `scheduler` and `Postgres`. The advisor homepage links
  to the signed-in web app and keeps "Try without an account" → `/workspace/`. **`/` and the START button must stay
  open with no login**: a login wall in front of them is a Linq disqualifier.
  Each service only redeploys when its watch paths change; a README-only merge (like PR #8) deploys nothing.
- **Deadline reminders** run inside the advisor every 6 h (PR #11) when `RAILWAY_ENVIRONMENT_NAME=production`.
  Local runs stay quiet unless `REMINDER_LOOP=1`; `REMINDER_LOOP=0` turns it off.
- **Redaction**: names and links are hidden only in *user* messages. Bot messages keep official links, and only phone
  numbers with 10+ digits are masked, so dates survive.
- **GPA parsing**: regex alternation order matters ("88/100" was once read as 0.32). Tests cover it.
- **Railway CLI** `railway volume add` crashed (CLI bug). The volume was added in the web UI instead.
- Local Docker isn't needed. Railway builds the Dockerfile.
- Health check after a deploy: `curl -s https://shortlist-production-646f479d.up.railway.app/api/health` should show
  `"linq":true`, the model name, and `"programs":974`.

## 7. Log of what was done

**Before kickoff (Dec 1–12):**
- Researched the idea: classmates said admissions info is what they need.
- Found QuantNet Compass already covers quant-only fit, so we widened to all fields.
- Hand-collected 53 quant-finance master's programs from official sites. This is prior work and is disclosed.

**Day 1, Dec 12:**
- Picked Linq as Main. Read and saved all five playbooks.
- Built the app skeleton (FastAPI + SQLite + Linq + rules/LLM brain, companion page, privacy, telemetry,
  reminders, tests).
- Chose Nebius as LLM provider. The organizers give no free tokens, so usage is self-paid.
- Benchmarked models:
  - `gpt-oss-120b` won for chat (fast, valid JSON);
  - Qwen3-30B won for extraction;
  - DeepSeek-V4.1-Flash and Nemotron-3-Nano failed by running out of tokens.
- Built the ingest pipeline. Added 18 CS and 9 DS programs, and hand-fixed bad values (Stanford, Cornell, UCSD).
- Deployed to Railway (Docker, `/data` volume, domain) and created the Linq webhook.
- First real iMessage test found replies rejected with error 1005. Fixed the send payload, added a test.
- Fixed mirror redaction: it hid the bot's own "I'm Shortlist" and masked dates as phone numbers.
- **Site updates posted:**
  - **v1:** launch.
  - **v2:** estimated fit for UK/HK instead of "Fit unknown"; fixed "first degree" being read as First-class.
  - **v3:** end-to-end iMessage reply timing (first real reply 1.4 s), shown on the page; newly named countries
    replace old ones.
- Added the Nebius power-up on the Challenges page. The project dropdown there must be set to Shortlist, not
  the empty "New project" draft.
- Gave 2 reviews to other builders.
- Saved sponsor proof for Linq (companion page + `+14152946302`) and Nebius (repo URL).
- Added this HANDOFF.md and CLAUDE.md. Invited the teammate to GitHub and Railway.

**Day 2, Dec 13 (branch `data/more-fields-curriculum`):**
- New `curriculum` table (total credits, structure, course list grounded in the page text).
- Program lists for the QS 2027 top 100 (outside mainland China), 20 fields, official URLs only; bot-blocked
  rows are marked `#403-` and skipped.
- About 120 programs on bot-blocked or JS-only pages were entered by hand from the official pages
  (`data/seed_manual.json`, loaded last). Their list rows are marked `#manual-`.
- The other ~800 were extracted offline by Claude agents (`ingest prepare` / `assemble`, same prompt and
  validation as `extract`); no Nebius spend. The reply loop still runs on Nebius gpt-oss-120b.
- New validation: home/domestic-only fees and deadlines are dropped; course lists taken from another
  program's page are dropped. Catalog: 80 → 974 programs.
- Merged as PR #1 (`eff6192`), deployed; live `/api/health` shows `"programs": 974` and 20 fields.
- **Site update v4 posted:** 80 → 974 programs in 20 fields, course lists, home-student fees dropped.
- First review received (@danvers, on v4): "Yes, smooth" / "it need more work but it is good in general" /
  loved "the global design and color palette". Feedback gate now: given 2/2, received 1/2, linked 0/1.

**Day 3–4, Dec 14–15 (web/app work led by @gong):**
- `7fc94ae`: bilingual guest application workspace at `/workspace/`: compare programs, start a PS/SOP draft,
  passphrase-encrypted profile kept in the browser, opt-in iMessage snapshot sharing (LINK / UNLINK).
- PR #5 (`51900bb`): signed-in web app (Next.js + FastAPI) synced with the advisor; the advisor reads only the
  preferences and up to five application stages the user approved (START, STATUS / 进度).
- PR #6 (`bb9e307`): Railway config for web, PostgreSQL API, scheduler and the iMessage bridge; auth rate limits per
  verified Railway visitor. The advisor redeployed at `bb9e307`; the web/api/scheduler services are not created yet.
- PR #8 (`3fba21e`): README rewritten around the Web, Mac, mobile and iMessage surfaces, with the service diagram
  and the pairing flow. README only; the Mac and mobile source is in PR #7, still open.
- **Site update v5 posted** (Dec 15, not linked to feedback): "New bilingual guest workspace at /workspace/: compare
  programs, start a statement draft, keep a passphrase-encrypted profile in your browser, and optionally share it
  with the iMessage advisor."
- Submit page check: given 2/2, received 1/2, linked 0/1; "What Feedback taught you" and the Nebius code
  repository field are both missing.

**Day 5, Dec 16:**
- @gong merged PR #7 (Mac and mobile clients) and PR #9 (architecture README), and deployed the `web`, `api` and
  `scheduler` services. The homepage still opens without login.
- Competition audit against the rules and both playbooks: no disqualifiers found. Plan in `../比赛适配方案.md`.
- PR #10 (`7f4ee11`): linked iMessage users now count as real users (the telemetry ping used to be skipped for them).
- PR #11 (`a530938`): deadline reminders now send from the advisor itself; before this, REMIND confirmed reminders
  that never went out because no cron existed. Deployed and checked live; tests: 52 passing.
- Submit page saved as a draft (not submitted): Nebius code repository, a new "What it does" that describes the
  product, and "How judges can test it". Linq proof already had the companion page, `+14152946302` and the repo.
- **Second review received** (@dexing, on v5, "Mostly" completed the task). Gate now: given 2/2, received 2/2,
  linked 0/1. Their points (all fixed in v6, below):
  - Waterloo came back at ~$53k against a $50k budget with no over-budget flag;
  - "tuition unverified · check budget" made budget fit impossible to judge, and budget fit is the core pitch;
  - the page promises 5 programs but they got 4 with no explanation;
  - suggestion: flag or filter over-budget results, and show tuition with its currency and source in the details.
- PR #12 (`6d91e3a`), **v6**: Waterloo isn't in the catalog and never showed up when the flow was replayed on
  production, so it most likely came from a free-form model answer quoting a fee. Changes:
  - model answers that quote money are now dropped;
  - programs whose smallest official fee already tops the budget are left out (`catalog.fee_floor_usd`;
    214 programs publish a fee but no total);
  - every line says ✓ in budget, fee only, or not published, with a one-line budget summary;
  - lists with fewer than 5 matches explain why, and the companion page says "up to 5";
  - program details always show a tuition row.

  Tests: 56 passing.
- **Site update v6 posted**, linked to @dexing's review: "Budget check is now honest: programs whose official fee
  alone tops your budget are left out, each line says in budget / fee only / not published, and fewer than 5
  matches are explained." Gate now 2/2/1.
- Submit page: "What Feedback taught you" filled (415 chars) and saved as a draft; it shows **All checked**, and
  the judges' version follows v6. The project card description (140-char limit) now reads: "Text START in iMessage
  to get a reach/target/safety list of master's programs with real deadlines, tuition and official links. No login."
- PR #13 (`10bb494`), **v7**: program details now show what you'd study. The `curriculum` table (782 programs, each
  with a source URL) feeds a 📚 block: credits and structure, up to 3 core courses, 3 electives and the capstone,
  with "+N more" and the course page link when it differs from the program link. Programs with no sourced course
  list say "course list not on file yet". The shortlist nudge, HELP and the companion page (EN/ZH) point to courses.
- PR #14 (`8d63df0`): 16 of 41 employment rates were stored as percentages (96.0), so details showed
  "9600% employed". The loader now reads rates above 1 as percentages. Tests: 60 passing.
- **Site update v7 posted** (Dec 16, not linked to a review): "Program details now show what you would study:
  credits, structure, core courses, electives and capstone from the official curriculum page (782 programs). Fixed
  rates shown as 9600% employed."
- PR #15 (`ab53dd7`, Dec 17): `catalog.find_by_name` finds the school first
  (full name or short name: BU, CMU, LSE, HKU, NYU…, table `SCHOOL_ALIASES`), then the program at that school, on
  whole words. A common word alone ("science") doesn't match when the text names another program word; with no
  school named only a program code used by one school matches ("MSCF"). It returns None rather than a program at
  another school. When the school is known but the program isn't on file, the reply lists up to 6 of its programs,
  closest first (`brain.format_school`). "tell me about <program>" opens it even if the model mislabels the intent.
  "I want to study in the US" no longer sets the major. Verified live: BU MSBA opens `bu-ms-ba`, "Columbia MS Data
  Science" lists Columbia's programs. Tests: 83 passing.
- **Site update v8 posted** (Dec 17, 09:08, not linked to a review; the field allows 200 characters): "Ask about a
  program by name and Shortlist finds the right school first ("BU MS in Business Analytics", "CMU MSCF"). If it
  isn't in the catalog, it lists that school's programs instead of guessing."
- PR #16 (`6f5da9b`, Dec 17): web chat -> iMessage handoff. Once the web chat
  has a list, `/api/brain` returns `handoff` and the page shows "📲 Keep this list in iMessage" (sms link with
  `START <8-char code>`). The iMessage webhook claims the code (`handoff.py`, table `handoff_codes`: digest only,
  single use, 24 h) and copies the web profile, then replies "Picked up your list from the web ✅" + the shortlist.
  The code never lands in turns/mirror/LLM history ("START (list from the web)"). Web REMIND now points to the
  button (web users have no phone). Why: only iMessage users count as real users, and the last iMessage turn was
  Dec 12. Verified live end to end: a real phone tap at 15:44 UTC got "Picked up your list…" + the list, the
  mirror shows "START (list from the web)", and the users ping returned 200. Tests: 87 passing.
- **Site update v9 posted** (Dec 17, 15:45, not linked to a review): "Tried Shortlist in the web chat? One tap on
  "Keep this list in iMessage" moves your list to iMessage with a one-time code, so deadline reminders can reach
  you."

---

## 8. Next steps (pick from the top)

1. **Final submit** before Sun Dec 20, 07:59 GMT (15:59 Beijing), once both of us agree. Pin a known-good
   version for judges first. It only counts once the email receipt arrives.
2. **Real users** (20% of the score): get students who are actually applying to text START. Testers and
   other builders don't count. Never simulate senders.
3. Short school names not in `SCHOOL_ALIASES` (e.g. "Wharton") only match by the school's full name: add them as
   they come up.
4. Fix the 14 outdated program URLs (find the current official pages).
5. Rule extractor misses phrasings like "math major". The LLM covers it, but rules-only mode doesn't.
6. Live on-demand lookup for programs not in the catalog: needs a search API, keep it to official sites.
7. Demo: 60-second screen recording of a real iMessage conversation + the companion page badges.
8. Submission: description, live link and repo URL are saved in the draft. Before the deadline, pin a known-good version for judges, then submit together (both of us agree first).
