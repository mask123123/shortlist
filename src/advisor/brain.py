"""The advisor: one inbound message in, 1-3 reply bubbles out.

Flow per message (target: < 5 s with an LLM, instant without):
  1. Commands first (START, a number, MORE, REMIND, RESET): deterministic, no LLM.
  2. Understand: rule extraction + one LLM call (JSON) -> profile updates + intent.
  3. Act: catalog lookups and matching are plain code, so facts are never invented.
  4. Write: short iMessage bubbles from templates; the LLM only writes free-form answers.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass

from . import catalog, llm, sharing, store
from .catalog import Program
from .config import settings
from .profile import COUNTRY_ALIASES, Profile, extract, match_alias, normalize_field

WELCOME = (
    "Hi! I'm Shortlist, your AI admissions advisor for master's programs 🎓\n\n"
    "Text me in one message: what you want to study, your undergrad major + GPA, "
    "where you'd like to go, and a rough budget.\n\n"
    "e.g. \"Data science in the US or UK, econ major, GPA 3.6, budget $60k\""
)
HELP = (
    "Things you can text me:\n"
    "• your background (field, GPA, GRE, countries, budget)\n"
    "• a number (1-5) for a program's courses, fees and deadlines\n"
    "• MORE for more options\n"
    "• REMIND to get deadline reminders\n"
    "• LINK to share from Shortlist, STATUS to check progress\n"
    "• RESET to start over"
)

SYSTEM_PROMPT = """You are Shortlist, an expert master's admissions advisor texting over iMessage.
Read the student's latest message and return JSON only:
{
 "profile": {"target_field": str|null, "undergrad_major": str|null, "gpa": number|null (4.0 scale; convert),
             "gre_quant": int|null, "english_test": str|null, "countries": [str], "budget_usd": int|null (total tuition),
             "intake": str|null, "goal": str|null},
 "intent": "profile" | "shortlist" | "more" | "program_question" | "general_question" | "remind" | "chitchat",
 "program": str|null,      // program the student asks about, as they named it
 "answer": str|null        // ONLY for general_question/chitchat: <= 320 chars, plain text, concrete
}
Rules: fill only what the student actually said. Countries as English names (USA, UK, Hong Kong, Canada...).
Never state specific numbers about a program (deadlines, tuition, stats) in "answer"; the app adds verified data.
Reply in the student's language."""


@dataclass
class Reply:
    bubbles: list[str]


# ---- formatting ---------------------------------------------------------

def _money(x: float | None) -> str | None:
    return f"${x / 1000:,.0f}k" if x else None


def _deadline(p: Program) -> str:
    nd = p.next_deadline()
    return f"{nd[1]:%b %-d, %Y} ({nd[0]})" if nd else "check site"


def _fee_text(p: Program, limit: int = 48) -> str:
    """The first fee the official page states, shortened for one iMessage line."""
    text = re.split(r"[;\n]", p.tuition_original or "")[0].strip()
    return text if len(text) <= limit else text[:limit - 1].rstrip(" ,") + "…"


def _line(i: int, p: Program, tier: str, fees: dict | None, budgeted: bool) -> str:
    facts = [f"next deadline {_deadline(p)}"]
    if fees and p.slug in fees:
        cost, currency = fees[p.slug]
        facts.append(f"tuition {currency} {cost:,.0f}")
    elif p.tuition_usd:
        facts.append(f"tuition ~USD {p.tuition_usd:,.0f}" + (" ✓ in budget" if budgeted else ""))
    elif p.tuition_original:
        facts.append(f"fee {_fee_text(p)}" + (" (no total, budget not checked)" if budgeted else ""))
    elif budgeted:
        facts.append("tuition not published · budget not checked")
    if p.avg_gpa:
        facts.append(f"avg GPA {p.avg_gpa:g}")
    mark = "≈" if tier != "Fit unknown" and catalog.is_estimate(p) else ""
    return f"{i}. {p.school} — {p.name} [{mark}{tier}]\n   " + " · ".join(facts)


def _priced(p: Program, fees: dict | None) -> bool:
    return catalog.tuition_usd(p, fees) is not None


def format_shortlist(profile: Profile, picks: list[tuple[Program, str]], fees: dict | None = None,
                     more: bool = False, k: int = 5) -> list[str]:
    head = f"Your shortlist ({profile.summary()}):" if profile.summary() else "Your shortlist:"
    budgeted = profile.budget_usd is not None
    body = "\n".join(_line(i + 1, p, t, fees, budgeted) for i, (p, t) in enumerate(picks))
    notes = []
    if budgeted:
        fit = sum(_priced(p, fees) for p, _ in picks)
        if fit == len(picks):
            notes.append(f"💰 All {fit} are within your budget on the published tuition. Pricier ones are left out.")
        elif fit == 0:
            notes.append("💰 None of these publish a tuition total I can check against your budget, "
                         "so look at their fee pages first. Programs over budget are left out.")
        else:
            notes.append(f"💰 {fit} of {len(picks)} are within your budget on the published tuition. The other "
                         f"{len(picks) - fit} " + ("publishes no total I can check, so it comes last."
                                                    if len(picks) - fit == 1 else
                                                    "publish no total I can check, so they come last.")
                         + " Over-budget ones are left out.")
    if len(picks) < k:
        where = f" in {'/'.join(profile.countries)}" if profile.countries else ""
        field = "/".join(profile.target_fields) or profile.target_field or ""
        notes.append("That's the last of them." if more else
                     f"Only {len(picks)} {field} program{'s' if len(picks) != 1 else ''}{where} "
                     f"{'match' if len(picks) != 1 else 'matches'} in my verified catalog, not {k}. "
                     "Add a country or raise the budget to see more.")
    if notes:
        body += "\n\n" + "\n".join(notes)
    nudge = ("Reply 1-%d for courses, fees and deadlines, MORE for other options, or REMIND for deadline texts."
             % len(picks))
    if any(t != "Fit unknown" and catalog.is_estimate(p) for p, t in picks):
        nudge = ("≈ = estimated from entry requirements and how selective the school is "
                 "(no class GPA published).\n\n" + nudge)
    if profile.budget_label:
        body += f"\n\nCross-currency estimates use ECB rates from {catalog.FX_DATE}."
    if profile.gpa is None and not profile.original_grade:
        nudge += " Send your GPA and I'll sort these into reach/target/safety."
    return [f"{head}\n\n{body}", nudge]


def _short(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit - 1].rstrip(" ,;") + "…"


def _course_list(names: tuple[str, ...], shown: int) -> str:
    listed = ", ".join(_short(n, 44) for n in names[:shown])
    return listed + (f" (+{len(names) - shown} more)" if len(names) > shown else "")


def _course_rows(p: Program, shown: int = 3) -> list[str]:
    """What you'd study, from the official curriculum page. Nothing is shown without a source."""
    c = catalog.curriculum(p.slug)
    if not c:
        return ["📚 course list not on file yet: see the program page"]
    head = " · ".join(x for x in [c.credits and _short(c.credits, 60), c.structure and _short(c.structure, 120)] if x)
    rows = [f"📚 {head}"] if head else []
    if c.core:
        rows.append(f"   core: {_course_list(c.core, shown)}")
    if c.electives:
        rows.append(f"   electives: {_course_list(c.electives, 3)}")
    if c.capstone:
        rows.append(f"   capstone: {_course_list(c.capstone, 1)}")
    if rows and c.source_url != p.url:
        rows.append(f"   courses from {c.source_url}")
    return rows


def format_program(p: Program, fees: dict | None = None) -> str:
    rows = [f"{p.school} — {p.name}", f"📍 {', '.join(x for x in [p.city, p.country] if x)}"]
    if p.class_size or p.avg_gpa or p.avg_gre_q:
        prof = [p.class_size and f"class of {p.class_size}", p.avg_gpa and f"avg GPA {p.avg_gpa:g}",
                p.avg_gre_q and f"GRE Q {p.avg_gre_q:g}",
                p.acceptance_rate and f"admit rate {p.acceptance_rate:.0%}"]
        rows.append("👥 " + " · ".join(x for x in prof if x))
    if p.avg_gpa is None:
        typical, basis = catalog.typical_gpa(p)
        rows.append(f"🎯 typical admit ≈ GPA {typical:.1f} (estimated from {basis}; not published)")
    if fees and p.slug in fees:
        cost, currency = fees[p.slug]
        rows.append(f"💰 tuition {currency} {cost:,.0f} (from your saved Shortlist fees)")
    elif p.tuition_original:
        total = f" · ≈ USD {p.tuition_usd:,.0f} total" if p.tuition_usd else " · no total to compare with a budget"
        rows.append(f"💰 tuition {p.tuition_original} (official page){total}")
    elif p.tuition_usd:
        rows.append(f"💰 tuition ≈ USD {p.tuition_usd:,.0f} total (official page)")
    else:
        rows.append("💰 tuition not published on the program page: check the school's fees page")
    dl = [f"{d.get('round')}: {d.get('date')}" for d in p.deadlines if d.get("date")]
    if dl:
        rows.append("📅 " + "; ".join(dl))
    if p.test_policy:
        rows.append(f"📝 tests: {p.test_policy[:120]}")
    rows.extend(_course_rows(p))
    if p.employed_rate or p.median_salary or p.mean_salary:
        job = [p.employed_rate and f"{p.employed_rate:.0%} employed",
               (p.median_salary and f"median base {_money(p.median_salary)}")
               or (p.mean_salary and f"mean base {_money(p.mean_salary)}")]
        rows.append("💼 " + " · ".join(x for x in job if x))
    if p.url:
        rows.append(f"🔗 {p.url}")
    if settings.workspace_url:
        rows.append(f"Open in Shortlist: {settings.workspace_url}/?program={p.slug}")
    return "\n".join(rows)


# ---- the turn -----------------------------------------------------------

_MONEY = re.compile(r"(?i)(?:[$£€¥]|\b(?:usd|cad|gbp|hkd|sgd|aud|eur|rmb|cny)\b)\s?\d|\d[\d,.]*\s?(?:k\b|usd|cad|gbp|dollars|pounds)")


def _states_money(text: str) -> bool:
    """Model text must not quote fees: tuition only ever comes from the catalog."""
    return bool(_MONEY.search(text))


def _next_question(profile: Profile) -> str | None:
    if not profile.target_field:
        return "What do you want to study? (e.g. CS, data science, finance, public health)"
    if not profile.ready:
        return "What was your undergrad major and GPA?"
    return None


def _gap_message(profile: Profile) -> str:
    covered = ", ".join(catalog.fields_covered())
    where = f" in {'/'.join(profile.countries)}" if profile.countries else ""
    return (
        f"I don't have verified {profile.target_field} programs{where} in my database yet "
        f"(right now: {covered}). I'm adding fields every day and I'll text you when "
        f"{profile.target_field} is in. Meanwhile, ask me anything about applying."
    )


def _save(uid: str, data: dict, shared: sharing.Linked | None) -> None:
    if shared:
        shared.save(data)
    else:
        store.save_profile(uid, data)


def format_school(schools: list[str], profile: Profile, asked: str = "", shown: int = 6) -> str:
    """'Columbia MS Data Science' when the catalog has no such program: say so, and list what it does have,
    closest to what was asked first."""
    want = _words(asked)
    progs = catalog.programs_at(schools)
    progs.sort(key=lambda p: (-len(want & _words(p.name)), p.field != profile.target_field, p.name))
    name = min(schools, key=len).removeprefix("The ")
    lines = [f"I couldn't match that to one program at {name}. In my verified catalog I have {len(progs)} there:"]
    lines += [f"• {p.name}" for p in progs[:shown]]
    if len(progs) > shown:
        lines.append(f"+{len(progs) - shown} more")
    lines.append(f'Ask about one by name, e.g. "tell me about {name} {progs[0].name}".')
    return "\n".join(lines)


def _show_shortlist(uid: str, profile: Profile, more: bool = False, shared: sharing.Linked | None = None) -> Reply:
    exclude = set(profile.shown) if more else set()
    fees = shared.fees if shared else None
    picks = catalog.shortlist(profile, exclude=exclude, fees=fees)
    if not picks:
        if more and profile.shown:
            return Reply(["That's everything I have that fits. Change a filter (countries, budget) to widen it."])
        if shared and shared.defaults:
            profile.shortlist = []
            _save(uid, profile.to_dict(), shared)
            return Reply([f"No matching programs for {profile.summary()}. Check your Shortlist filters."])
        return Reply([_gap_message(profile)])
    profile.shortlist = [p.slug for p, _ in picks]
    profile.shown = sorted(set(profile.shown) | set(profile.shortlist))
    _save(uid, profile.to_dict(), shared)
    return Reply(format_shortlist(profile, picks, fees, more=more))


async def respond(uid: str, text: str, *, shared: sharing.Linked | None = None) -> Reply:
    cmd = text.strip().lower()
    refresh = cmd in {"start", "shortlist", "选校", "推荐", "hi", "hello", "hey", "你好"}
    if shared:
        if "preferences" in shared.fields and cmd not in {"help", "?", "reset", "restart", "start over"}:
            if not await shared.load_preferences():
                return Reply(["Could not read your latest preferences. Check Shortlist settings and retry START."])
        values = {**shared.fields, **shared.defaults, **shared.chat}
        if refresh:
            # Restore populated App values on START. Keep chat answers to missing questions.
            values.update({k: v for k, v in shared.defaults.items() if v not in (None, [])})
            if shared.defaults.get("original_grade"):
                values["gpa"] = None
            if shared.defaults:
                values["shown"] = []
        profile = Profile.from_dict(values)
    else:
        user = store.get_user(uid)
        profile = Profile.from_dict(json.loads(user["profile"]) if user else {})

    # 1. commands
    if shared and refresh:
        if q := _next_question(profile):
            if shared.defaults:
                profile.shortlist = []
                _save(uid, profile.to_dict(), shared)
            return Reply([q])
        return _show_shortlist(uid, profile, shared=shared)
    if cmd in {"start", "hi", "hello", "hey", "你好"} and not profile.target_field:
        return Reply([WELCOME])
    if cmd in {"help", "?"}:
        return Reply([HELP + ("\n• CV for your summary, UNLINK to revoke sharing" if shared else "")])
    if cmd in {"reset", "restart", "start over"}:
        _save(uid, {}, shared)
        if shared:
            return Reply(["Chat reset. Send START to use shared defaults or UNLINK to revoke sharing."])
        return Reply(["Fresh start. " + WELCOME])
    if re.fullmatch(r"[1-9]", cmd) and profile.shortlist:
        i = int(cmd) - 1
        if i < len(profile.shortlist) and (p := catalog.by_slug(profile.shortlist[i])):
            return Reply([format_program(p, shared.fees if shared else None), "Want reminders for this one? Reply REMIND."])
    if cmd in {"more", "more options", "next"}:
        return _show_shortlist(uid, profile, more=True, shared=shared)
    if cmd in {"remind", "remind me", "reminders"}:
        return _remind(uid, profile)

    # 2. understand
    updates = extract(text)
    history = [{"role": "assistant" if t["role"] == "advisor" else "user", "content": t["text"]}
               for t in ([] if shared else store.recent_turns(uid, 6))]
    llm_out = None if shared else await llm.chat_json(
        SYSTEM_PROMPT + f"\nCurrent profile: {profile.summary() or 'empty'}",
        history + [{"role": "user", "content": text}],
    )
    intent = "profile" if updates else "chitchat"
    if llm_out:
        llm_profile = {k: v for k, v in (llm_out.get("profile") or {}).items() if v not in (None, "", [])}
        if "target_field" in llm_profile:
            llm_profile["target_field"] = normalize_field(llm_profile["target_field"])
        if "countries" in llm_profile:  # "United Kingdom" -> "UK", matching the catalog
            llm_profile["countries"] = sorted({c for x in llm_profile["countries"]
                                               for c in match_alias(str(x), COUNTRY_ALIASES)})
        updates = {**updates, **llm_profile}
        intent = llm_out.get("intent") or intent

    adding = bool(re.search(r"(?i)\b(also|too|as well|add|plus)\b|另外|也", text))
    changed = profile.merge(updates, add_countries=adding)
    _save(uid, profile.to_dict(), shared)

    # 3. act
    if intent == "remind":
        return _remind(uid, profile)
    if intent == "more":
        return _show_shortlist(uid, profile, more=True, shared=shared)
    if intent == "program_question" or (profile.shortlist and _mentions_shortlist(profile, text)) or \
            (_ASKS_ABOUT.search(text) and catalog.find_by_name(text)):
        ref = (llm_out or {}).get("program") or text
        p = _from_shortlist(profile, ref) or catalog.find_by_name(ref) or catalog.find_by_name(text)
        if p:
            return Reply([format_program(p, shared.fees if shared else None)])
        if schools := catalog.find_school(ref) or catalog.find_school(text):
            return Reply([format_school(schools, profile, f"{ref} {text}")])
    if changed or intent in {"profile", "shortlist"}:
        if q := _next_question(profile):
            return Reply([("Got it. " if changed else "") + q])
        return _show_shortlist(uid, profile, shared=shared)
    if llm_out and llm_out.get("answer") and not _states_money(llm_out["answer"]):
        return Reply([llm_out["answer"]])
    if q := _next_question(profile):
        return Reply([q])
    return Reply(["I can help with program choices, deadlines and requirements. Text HELP to see what I can do."])


_STOP = {"university", "college", "of", "the", "in", "and", "school", "institute", "technology", "ms", "msc", "master"}


def _words(s: str) -> set[str]:
    return {w for w in re.findall(r"[a-z]+", s.lower()) if len(w) > 2 and w not in _STOP}


def _from_shortlist(profile: Profile, ref: str) -> Program | None:
    """'the imperial one' -> the Imperial program the user was just shown."""
    want = _words(ref)
    best, best_hits = None, 0
    for slug in profile.shortlist:
        p = catalog.by_slug(slug)
        hits = len(want & _words(f"{p.school} {p.name} {slug.replace('-', ' ')}")) if p else 0
        if hits > best_hits:
            best, best_hits = p, hits
    return best


_ASKS_ABOUT = re.compile(r"(?i)\b(tell me|more about|details?|what about|how about)\b")


def _mentions_shortlist(profile: Profile, text: str) -> bool:
    return bool(_ASKS_ABOUT.search(text)) and _from_shortlist(profile, text) is not None


WEB_REMIND = ("Deadline texts need iMessage. Tap \"Keep this list in iMessage\" below: your list moves over and "
              "you can reply REMIND there.")


def resume_from_web(uid: str, web_uid: str | None) -> Reply:
    """'START K7M2QX9P' from the web chat's handoff button: carry that profile into this iMessage chat."""
    web = store.get_user(web_uid) if web_uid else None
    data = json.loads(web["profile"]) if web else {}
    if not data.get("target_field"):
        return Reply(["That code has expired or was already used. Text START and I'll build your list here "
                      "(takes one message)."])
    profile = Profile.from_dict({**data, "shown": []})
    reply = _show_shortlist(uid, profile)
    return Reply(["Picked up your list from the web ✅ Same programs, now in iMessage. Reply REMIND and I'll text "
                  "you 14 and 3 days before each deadline."] + reply.bubbles)


def _remind(uid: str, profile: Profile) -> Reply:
    if (user := store.get_user(uid)) and user["channel"] == "web":
        return Reply([WEB_REMIND])
    if not profile.shortlist:
        return Reply(["Let's build your shortlist first, then I'll watch the deadlines. " + (_next_question(profile) or "")])
    store.watch(uid, profile.shortlist, reminders=True)
    return Reply([f"Done ✅ I'll text you 14 days and 3 days before each deadline on your list "
                  f"({len(profile.shortlist)} programs). Text STOP anytime to stop messages."])
