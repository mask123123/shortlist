"""Build *leads* from an existing read-only discovery index. Never mark them verified."""

import argparse
import json
from pathlib import Path
import sqlite3


def discover(index: Path):
    con = sqlite3.connect(index.resolve().as_uri() + "?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        """
        SELECT p.slug,p.school,p.program_name AS name,p.field,p.country,p.city,p.official_url AS url,
        p.duration_months,a.application_cycle AS cycle,a.deadlines,a.tuition_original AS tuition_text,
        a.english_test_policy AS english_policy,a.gre_gmat_policy AS test_policy,a.prerequisites AS requirements,
        a.source_url AS application_url,c.courses,c.total_credits AS credits,c.structure,c.source_url AS curriculum_url
        FROM programs p LEFT JOIN application_info a ON p.id=a.program_id
        LEFT JOIN curriculum c ON p.id=c.program_id
        WHERE p.country IN ('Hong Kong','Singapore') ORDER BY p.slug"""
    ).fetchall()
    con.close()
    leads = []
    for raw in rows:
        p = dict(raw)
        if p["slug"].split("-")[0] in ("hku", "hkust", "polyu", "cuhk"):
            p["school"] = "The " + p["school"].removeprefix("The ")
        p["deadlines"] = json.loads(p["deadlines"] or "[]")
        p["courses"] = json.loads(p["courses"] or "[]")
        leads.append({k: v for k, v in p.items() if v and not (k.endswith("_url") and v == p["url"])})
    return leads


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("index", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    data = discover(args.index)
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
