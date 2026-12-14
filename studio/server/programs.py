from datetime import date
from typing import Literal

import catalog
from catalog.matching import applicable_cycle
from catalog import world
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select

from accounts import CurrentUser
from storage import DB, Application, Favorite

router = APIRouter()


class Profile(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=20000, allow_inf_nan=False)
    name: str | None = None
    email: str | None = None
    university: str | None = None
    major: str | None = None
    degree: str | None = None
    target_degree: str | None = None
    graduation_year: int | None = Field(None, ge=1900, le=2200)
    graduation_month: int | None = Field(None, ge=1, le=12)
    rank: str | None = None
    gpa: float | None = Field(None, ge=0, le=100)
    gpa_scale: float | None = Field(None, gt=0, le=100)
    academic_grade: Literal["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D", "F"] | None = (
        None
    )
    honours: (
        Literal["first", "upper_second", "lower_second", "second", "third", "ordinary"] | None
    ) = None
    ielts: float | None = Field(None, ge=0, le=9)
    ielts_min: float | None = Field(None, ge=0, le=9)
    ielts_listening: float | None = Field(None, ge=0, le=9, multiple_of=0.5)
    ielts_reading: float | None = Field(None, ge=0, le=9, multiple_of=0.5)
    ielts_writing: float | None = Field(None, ge=0, le=9, multiple_of=0.5)
    ielts_speaking: float | None = Field(None, ge=0, le=9, multiple_of=0.5)
    ielts_date: str | None = Field(None, pattern=r"^\d{4}-\d{2}(-\d{2})?$")
    toefl: float | None = Field(None, ge=0, le=120)
    gre: int | None = Field(None, ge=0, le=340)
    gre_writing: float | None = Field(None, ge=0, le=6, multiple_of=0.5)
    gmat: int | None = Field(None, ge=0, le=805)
    work_months: int | None = Field(None, ge=0, le=1200)
    english_medium: bool | None = None
    budget: float | None = Field(None, ge=0, le=1e12)
    budget_currency: str | None = None
    countries: list[str] | None = Field(None, max_length=100)
    fields: list[str] | None = Field(None, max_length=100)
    intake: str | None = None
    internships: str | None = None
    research: str | None = None
    awards: str | None = None
    skills: str | None = None
    notes: str | None = None
    sources: dict[str, dict[str, str]] | None = None
    onboarded: bool = False

    @field_validator("ielts_date")
    @classmethod
    def valid_sitting(cls, value):
        if value:
            date.fromisoformat(value + "-01" if len(value) == 7 else value)
        return value

    @field_validator("academic_grade", "honours", mode="before")
    @classmethod
    def optional_level(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value

    @field_validator(
        "graduation_month",
        "graduation_year",
        "gpa",
        "gpa_scale",
        "ielts",
        "ielts_min",
        "ielts_listening",
        "ielts_reading",
        "ielts_writing",
        "ielts_speaking",
        "toefl",
        "gre",
        "gre_writing",
        "gmat",
        "work_months",
        "budget",
        mode="before",
    )
    @classmethod
    def numeric(cls, value):
        if isinstance(value, bool):
            raise ValueError("请输入数字")
        return None if isinstance(value, str) and not value.strip() else value


class Scenario(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile: Profile


def combined(user, changes=None):
    data = {"name": user.name, "email": user.email, "onboarded": False, **user.profile}
    if changes:
        data.update(changes.model_dump(exclude_unset=True))
        if (
            data.get("gpa") is not None
            and data.get("gpa_scale")
            and data["gpa"] > data["gpa_scale"]
        ):
            raise HTTPException(422, "GPA 不应超过满分")
        if (
            data.get("ielts") is not None
            and data.get("ielts_min") is not None
            and data["ielts_min"] > data["ielts"]
        ):
            raise HTTPException(422, "雅思最低单项不应高于总分")
    return data


@router.get("/profile")
def get_profile(user: CurrentUser):
    return combined(user)


@router.put("/profile")
def save_profile(body: Profile, user: CurrentUser, db: DB):
    # Enforce this only for the saved result. A what-if scenario may override the minimum.
    data = combined(user, body)
    bands = [data.get("ielts_" + k) for k in ("listening", "reading", "writing", "speaking")]
    if None not in bands:
        smallest = min(bands)
        if (
            "ielts_min" in body.model_fields_set
            and body.ielts_min is not None
            and body.ielts_min != smallest
        ):
            raise HTTPException(422, "雅思最低单项与四科成绩不一致，请核对本次成绩。")
        if data.get("ielts") is not None and smallest > data["ielts"]:
            raise HTTPException(422, "雅思最低单项不应高于总分")
        data["ielts_min"] = smallest
    user.profile = data
    db.commit()
    return user.profile


def program_or_404(slug):
    item = catalog.get_program(slug)
    if not item:
        raise HTTPException(404, "未找到该项目")
    return item


def enrich(db, user, rows, changes=None, favorites_only=False):
    favs = set(db.scalars(select(Favorite.slug).where(Favorite.user_id == user.id)))
    applications = dict(
        db.execute(
            select(Application.slug, Application.id).where(
                Application.user_id == user.id
            )
        ).all()
    )
    if rows is None:
        rows = catalog.list_programs()
        for slug in sorted(favs.union(applications)):
            if slug.startswith("qs-") and (p := catalog.get_program(slug)):
                rows.append(p)
    # Keep contact information, free-text experience and file sources out of matching.
    profile = {
        k: v
        for k, v in combined(user, changes).items()
        if v is not None
        and k
        not in {
            "name",
            "email",
            "notes",
            "internships",
            "awards",
            "research",
            "sources",
            "skills",
            "ielts_date",
        }
    }
    return [
        {
            **p,
            "cycle_applicable": applicable_cycle(p, profile),
            "next_deadline": p["next_deadline"]
            if applicable_cycle(p, profile)
            else None,
            "match": catalog.match_program(
                p,
                {k: v for k, v in profile.items() if k != "fields"}
                if p.get("qs_rank")
                else profile,
            ),
            "favorite": p["slug"] in favs,
            "application_id": applications.get(p["slug"]),
        }
        for p in rows
        if not favorites_only or p["slug"] in favs
    ]


# The catalog, rule checks and per-user flags are already JSON primitives. Sending
# them directly avoids a second recursive walk over all 106 programs per request.
@router.get("/program-flags")
def flags(db: DB, user: CurrentUser):
    return list(db.scalars(select(Favorite.slug).where(Favorite.user_id == user.id)))


@router.get("/qs/schools")
def qs_schools(user: CurrentUser):
    return JSONResponse(world.overview())


@router.get("/qs/programs")
def qs_programs(
    user: CurrentUser,
    q: str = Query("", max_length=120),
    domain: str = Query("", max_length=100),
    country: str = Query("", max_length=80),
    offset: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=80),
):
    return JSONResponse(world.search(q, domain, country, offset, limit))


@router.get("/programs")
def programs(db: DB, user: CurrentUser):
    return JSONResponse(enrich(db, user, None))


@router.get("/programs/{slug}")
def detail(slug: str, db: DB, user: CurrentUser):
    return enrich(db, user, [program_or_404(slug)])[0]


@router.post("/matches")
def simulate(body: Scenario, db: DB, user: CurrentUser):
    return JSONResponse(enrich(db, user, None, body.profile))


@router.get("/favorites")
def favorites(db: DB, user: CurrentUser):
    return JSONResponse(enrich(db, user, None, favorites_only=True))


@router.put("/favorites/{slug}")
def add_favorite(slug: str, db: DB, user: CurrentUser):
    item = program_or_404(slug)
    if not db.scalar(select(Favorite.id).where(Favorite.user_id == user.id, Favorite.slug == slug)):
        db.add(Favorite(user_id=user.id, slug=slug))
        db.commit()
    return enrich(db, user, [item])[0]


@router.delete("/favorites/{slug}")
def remove_favorite(slug: str, db: DB, user: CurrentUser):
    row = db.scalar(select(Favorite).where(Favorite.user_id == user.id, Favorite.slug == slug))
    if row:
        db.delete(row)
        db.commit()
    return {"ok": True}
