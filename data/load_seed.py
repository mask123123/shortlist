"""Rebuild programs.db from schema.sql + seed_programs.json.

Usage: python3 data/load_seed.py
The database is rebuilt from scratch each run, so edit the JSON and rerun.
"""
import json
import sqlite3
from pathlib import Path

HERE = Path(__file__).resolve().parent
DB = HERE / "programs.db"
RETRIEVED_AT = "2026-12-12"
# The first 53 programs were all quant finance; new seed files should set "field".
DEFAULT_FIELD = "Quantitative Finance"

PROGRAM_COLS = ["slug", "school", "program_name", "degree", "field", "country", "city",
                "department", "duration_months", "stem_designated", "official_url", "notes"]
ADM_COLS = ["cohort_year", "applicants", "admits", "acceptance_rate", "class_size", "avg_gpa",
            "avg_gre_quant", "pct_international", "pct_female", "avg_age", "source_url", "notes"]
EMP_COLS = ["graduating_year", "employed_at_graduation", "employed_3_months", "employed_6_months",
            "median_base_salary_usd", "mean_base_salary_usd", "median_signing_bonus_usd",
            "top_employers", "top_roles", "source_url", "notes"]
APP_COLS = ["application_cycle", "tuition_total_usd", "tuition_original", "deadlines",
            "decision_timeline", "gre_gmat_policy", "english_test_policy", "prerequisites",
            "application_fee_usd", "source_url", "notes"]
CUR_COLS = ["total_credits", "structure", "courses", "source_url", "notes"]


def insert(cur, table, cols, row, extra=None):
    values = {c: row.get(c) for c in cols}
    for k in ("deadlines", "courses"):
        if k in values and values[k] is not None:
            values[k] = json.dumps(values[k], ensure_ascii=False)
    if extra:
        values.update(extra)
    keys = list(values)
    cur.execute(
        f"INSERT INTO {table} ({', '.join(keys)}) VALUES ({', '.join('?' for _ in keys)})",
        [values[k] for k in keys],
    )
    return cur.lastrowid


def main():
    if DB.exists():
        DB.unlink()
    con = sqlite3.connect(DB)
    con.executescript((HERE / "schema.sql").read_text())
    cur = con.cursor()
    # Later files override earlier ones by slug, field by field: a later
    # entry's non-empty values win, and values it leaves out are kept.
    def overlay(old, new):
        out = dict(old)
        for k, v in new.items():
            if isinstance(v, dict) and isinstance(out.get(k), dict):
                out[k] = overlay(out[k], v)
            elif v not in (None, "", []):
                out[k] = v
        return out

    merged = {}
    # Hand-collected quant files first (in order), then any other seed_*.json, e.g. from ingest.
    # seed_manual.json (hand-verified on official sites) goes last so it wins over auto-extraction.
    first = ["seed_programs.json", "seed_batch2.json", "seed_batch3.json", "seed_batch4.json"]
    last = ["seed_manual.json"]
    rest = sorted(p.name for p in HERE.glob("seed_*.json") if p.name not in first + last)
    for name in first + rest + last:
        path = HERE / name
        if path.exists():
            for p in json.loads(path.read_text()):
                merged[p["slug"]] = overlay(merged.get(p["slug"], {}), p)
    programs = list(merged.values())
    for p in programs:
        p.setdefault("field", DEFAULT_FIELD)
        pid = insert(cur, "programs", PROGRAM_COLS, p)
        meta = {"program_id": pid, "retrieved_at": p.get("retrieved_at", RETRIEVED_AT)}
        if "admissions" in p:
            insert(cur, "admissions_stats", ADM_COLS, p["admissions"], meta)
        if "employment" in p:
            insert(cur, "employment_stats", EMP_COLS, p["employment"], meta)
        if "application" in p:
            insert(cur, "application_info", APP_COLS, p["application"], meta)
        if "curriculum" in p:
            insert(cur, "curriculum", CUR_COLS, p["curriculum"], meta)
    con.commit()
    for t in ["programs", "admissions_stats", "employment_stats", "application_info", "curriculum"]:
        print(t, cur.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0])
    con.close()


if __name__ == "__main__":
    main()
