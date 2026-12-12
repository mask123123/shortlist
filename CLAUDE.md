# Notes for coding agents

Read @HANDOFF.md first: it has the competition rules, the product, the architecture, what is done and what is next.

Non-negotiables:
- Never fake users, telemetry, badge numbers or conversation turns.
- Never put secrets in git.
- Never bypass bot blocks or scrape login-gated sites.
- Program facts come only from `data/programs.db`, never from the LLM.

Before pushing: `uv run pytest -q`. **`main` deploys to production on push**, so work on a branch.
After shipping, add a line to the log in HANDOFF.md.
