"""The student profile and a fast rule-based extractor.

The rules always run (they cost nothing). When an LLM is configured, its extraction
is merged on top, so the bot still works if the model is slow or missing.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field, fields

# Canonical discipline -> phrases people actually type. Extend as the catalog grows.
FIELD_ALIASES: dict[str, list[str]] = {
    "Quantitative Finance": ["quant", "financial engineering", "mfe", "mscf", "math finance",
                             "mathematical finance", "computational finance", "financial mathematics",
                             "金工", "金数", "金融工程", "金融数学"],
    "Finance": ["finance", "msf", "master of finance", "金融"],
    "Computer Science": ["computer science", "cs", "mscs", "software", "计算机"],
    "Data Science": ["data science", "data scientist", "machine learning", "ml", "ai", "数据科学"],
    "Business Analytics": ["business analytics", "analytics", "msba", "商业分析"],
    "Statistics": ["statistics", "stats", "biostatistics", "统计"],
    "Economics": ["economics", "econ", "经济"],
    "Accounting": ["accounting", "macc", "会计"],
    "Management": ["management", "mim", "master in management", "管理"],
    "Marketing": ["marketing", "市场营销"],
    "Electrical Engineering": ["electrical engineering", "ece", "ee", "电子", "电气"],
    "Mechanical Engineering": ["mechanical engineering", "mechanical", "机械"],
    "Public Health": ["public health", "mph", "公共卫生"],
    "Education": ["education", "tesol", "教育"],
    "Law": ["llm", "law", "法律"],
    "Design": ["design", "hci", "ux", "interaction design", "设计"],
    "Public Policy": ["public policy", "mpp", "mpa", "公共政策"],
    "Civil Engineering": ["civil engineering", "structural engineering", "土木"],
    "Chemical Engineering": ["chemical engineering", "化工", "化学工程"],
    "Biomedical Engineering": ["biomedical engineering", "bme", "bioengineering", "生物医学工程"],
    "Materials Science": ["materials science", "materials engineering", "材料"],
    "Industrial Engineering": ["industrial engineering", "operations research", "ieor", "工业工程", "运筹"],
    "Mathematics": ["mathematics", "applied mathematics", "数学"],
    "Physics": ["physics", "物理"],
    "Information Systems": ["information systems", "mis", "information management", "信息系统", "信息管理"],
}

COUNTRY_ALIASES: dict[str, list[str]] = {
    "USA": ["usa", "us", "u.s.", "america", "united states", "states", "美国"],
    "UK": ["uk", "u.k.", "britain", "england", "united kingdom", "london", "英国"],
    "Hong Kong": ["hong kong", "hk", "香港"],
    "Canada": ["canada", "加拿大"],
    "Switzerland": ["switzerland", "swiss", "瑞士"],
    "Singapore": ["singapore", "新加坡"],
    "Australia": ["australia", "澳洲", "澳大利亚"],
    "Germany": ["germany", "德国"],
    "France": ["france", "法国"],
    "Netherlands": ["netherlands", "holland", "荷兰"],
}


@dataclass
class Profile:
    target_field: str | None = None      # canonical discipline, e.g. "Data Science"
    target_fields: list[str] = field(default_factory=list)
    original_grade: str | None = None
    budget_label: str | None = None
    undergrad_major: str | None = None
    gpa: float | None = None             # always stored on a 4.0 scale
    gre_quant: int | None = None
    english_test: str | None = None      # e.g. "IELTS 7.0" / "TOEFL 105"
    countries: list[str] = field(default_factory=list)
    budget_usd: float | None = None        # max total tuition
    intake: str | None = None            # e.g. "Fall 2027"
    goal: str | None = None              # career goal, free text
    # bookkeeping, not shown to the user
    shortlist: list[str] = field(default_factory=list)   # slugs last shown, in order
    shown: list[str] = field(default_factory=list)       # every slug ever shown
    asked_prefs: bool = False

    @classmethod
    def from_dict(cls, d: dict) -> "Profile":
        names = {f.name for f in fields(cls)}
        return cls(**{k: v for k, v in (d or {}).items() if k in names})

    def to_dict(self) -> dict:
        return asdict(self)

    def merge(self, updates: dict, add_countries: bool = False) -> list[str]:
        """Apply non-empty updates; return the names of fields that changed.

        Newly named countries replace the old ones ("in the US" after "UK or HK" means the US),
        unless the student says they are adding ("also Canada")."""
        changed = []
        for k, v in updates.items():
            if k not in PUBLIC_FIELDS or v in (None, "", []):
                continue
            if k == "countries":
                v = sorted(set(self.countries) | set(v)) if add_countries else sorted(set(v))
            if k == "target_field" and self.target_fields:
                self.target_fields = []
                changed.append("target_fields")
            elif k == "budget_usd":
                self.budget_label = None
            elif k == "gpa":
                self.original_grade = None
            if getattr(self, k) != v:
                setattr(self, k, v)
                changed.append(k)
        return changed

    @property
    def ready(self) -> bool:
        """Enough to produce a first shortlist."""
        return bool(self.target_field and (self.gpa is not None or self.original_grade or self.undergrad_major))

    def summary(self) -> str:
        bits = [
            "/".join(self.target_fields) or self.target_field,
            f"GPA {self.gpa:.2f}/4" if self.gpa is not None else self.original_grade,
            self.intake,
            self.gre_quant and f"GRE Q{self.gre_quant}",
            self.english_test,
            self.countries and "/".join(self.countries),
            self.budget_label or (f"budget ≤${self.budget_usd:,.0f}" if self.budget_usd is not None else None),
        ]
        return " · ".join(b for b in bits if b)


PUBLIC_FIELDS = {"target_field", "undergrad_major", "gpa", "gre_quant", "english_test",
                 "countries", "budget_usd", "intake", "goal"}


def _has_phrase(text: str, phrase: str) -> bool:
    if re.search(r"[^\x00-\x7f]", phrase):  # CJK: plain substring
        return phrase in text
    return re.search(rf"(?<![a-z]){re.escape(phrase)}(?![a-z])", text) is not None


def match_alias(text: str, table: dict[str, list[str]]) -> list[str]:
    t = text.lower()
    return [canon for canon, phrases in table.items() if any(_has_phrase(t, p) for p in phrases)]


def normalize_field(value: str | None) -> str | None:
    if not value:
        return None
    hits = match_alias(value, FIELD_ALIASES)
    return hits[0] if hits else value.strip().title()


def extract(text: str) -> dict:
    """Cheap regex/keyword extraction from one message."""
    out: dict = {}
    t = text.lower()

    fields_hit = match_alias(text, FIELD_ALIASES)
    if fields_hit:
        # "Quantitative Finance" beats the generic "Finance" when both match.
        out["target_field"] = fields_hit[0]

    countries = match_alias(text, COUNTRY_ALIASES)
    if countries:
        out["countries"] = countries

    m = re.search(r"gpa\D{0,6}(\d{2,3}(?:\.\d)?|\d(?:\.\d{1,2})?)\s*(?:/\s*(\d+(?:\.\d+)?))?", t) or \
        re.search(r"\b(\d\.\d{1,2})\s*/\s*(4(?:\.0)?|4\.3|5(?:\.0)?)\b", t)
    if m:
        gpa = float(m.group(1))
        scale = float(m.group(2)) if m.group(2) else (100.0 if gpa > 5 else 4.0)
        out["gpa"] = round(min(4.0, gpa / scale * 4.0), 2) if scale != 4.0 else gpa

    m = re.search(r"gre\D{0,12}(?:q\D{0,3})?(1[3-7]\d)", t) or re.search(r"\bq\s?(1[3-7]\d)\b", t)
    if m:
        out["gre_quant"] = int(m.group(1))

    m = re.search(r"(ielts|toefl)\D{0,4}(\d{1,3}(?:\.\d)?)", t)
    if m:
        out["english_test"] = f"{m.group(1).upper()} {m.group(2)}"

    m = re.search(r"(?:budget|under|below|max|up to|<)\D{0,6}\$?\s?(\d{2,3})(?:[,.]?(\d{3}))?\s*(k)?", t)
    if m:
        n = int(m.group(1) + (m.group(2) or ""))
        if m.group(3) or n < 1000:
            n *= 1000
        out["budget_usd"] = n

    m = re.search(r"(fall|spring|autumn)\s*(20\d\d)", t)
    if m:
        out["intake"] = f"{m.group(1).title().replace('Autumn', 'Fall')} {m.group(2)}"

    for m in re.finditer(r"(?:major(?:ed)? in|studying|studied|study|my major is|undergrad in|bachelor'?s? in)"
                         r"\s+([a-z &]{2,40})", t):
        if re.search(r"\bto\s*$", t[:m.start()]):  # "want to study X" is the target, not the major
            continue
        # "studied economics in China" -> "economics"; "study in the US" names no major at all
        major = re.split(r"(?:^|\s)(?:in|at|abroad|with|for|from|but|so|and i|because|next|this|my)\b",
                         m.group(1))[0].strip(" &")
        if major:
            out["undergrad_major"] = major.title()
            break
    return out
