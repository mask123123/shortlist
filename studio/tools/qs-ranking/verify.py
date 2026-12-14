"""Validate our localized roster against the official QS 2027 top-100 table."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

PROFILE = Path(__file__).resolve().parents[2] / "server/catalog/qs2027.json"
SOURCE = "https://www.topuniversities.com/qs-top-uni-wur"
QS_NAMES = {
    "ucl.ac.uk": "UCL",
    "nus.edu.sg": "National University of Singapore (NUS)",
    "ntu.edu.sg": "Nanyang Technological University, Singapore (NTU Singapore)",
    "cuhk.edu.hk": "The Chinese University of Hong Kong (CUHK)",
    "cityu.edu.hk": "City University of Hong Kong (CityUHK)",
    "ntu.edu.tw": "National Taiwan University (NTU)",
    "kfupm.edu.sa": "KFUPM",
    "kaist.ac.kr": "KAIST",
    "fu-berlin.de": "Freie Universitaet Berlin",
}


def validate(rows, official):
    if len(rows) != 102 or len({row["domain"] for row in rows}) != len(rows):
        raise ValueError("2027 snapshot requires 102 distinct university domains")
    actual = []
    for row in rows:
        url, domain = urlsplit(row["url"]), row["domain"]
        if url.scheme != "https" or not ("." + (url.hostname or "")).endswith("." + domain):
            raise ValueError("Homepage domain mismatch for " + domain)
        if row["source"] != SOURCE or not row["zh"].strip() or not row["name"].strip():
            raise ValueError("Missing name or attribution for " + domain)
        actual.append((row["rank"], QS_NAMES.get(domain, row["name"]), row["country"]))
    if actual != sorted(actual, key=lambda item: item[0]):
        raise ValueError("Roster order must be ascending by rank")
    expected = []
    for token, school, location in official:
        rank = int(str(token).strip().lstrip("="))
        if 1 <= rank <= 100:
            region = location.rsplit(",", 1)[-1].strip()
            expected.append((rank, school.strip(), "Hong Kong" if region == "Hong Kong SAR China" else region))
    if sorted(actual) != sorted(expected):
        raise ValueError(f"Check differences against QS: {set(actual) ^ set(expected)}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("snapshot", type=Path, help="JSON array of [rank, name, city and country] triples from QS")
    args = cli.parse_args()
    validate(json.loads(PROFILE.read_text(encoding="utf-8")), json.loads(args.snapshot.read_text(encoding="utf-8")))
    print("Verified 102 universities with QS 2027 ranks 1–100, including ties.")
