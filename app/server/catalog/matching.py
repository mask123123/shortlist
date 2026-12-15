"""Explainable fit, not an admission predictor. Inputs are the published catalog view."""

from __future__ import annotations

from math import isfinite
import re


def _number(value):
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
        return number if isfinite(number) and number >= 0 else None
    except (ValueError, TypeError):
        return None


def _language(program, profile, add):
    """Compare alternate routes separately. Do not penalize an unmet alternative."""
    waived = profile.get("english_medium") is True and program.get("moi_allowed")
    ielts = _number(profile.get("ielts"))
    low = _number(profile.get("ielts_min"))
    toefl = _number(profile.get("toefl"))
    checks = []
    if program.get("ielts") and (ielts is not None or low is not None or (not waived and toefl is None)):
        for field, label, value in [("ielts", "雅思总分", ielts), ("ielts_min", "雅思最低单项", low)]:
            target = program.get(field)
            if target is None:
                continue
            if value is None:
                checks.append((field, "unknown", f"{label}要求 {target:g}，尚未填写。"))
            elif value < target:
                checks.append(
                    (field, "warning", f"{label} {value:g}，距要求 {target:g} 差 {target-value:g} 分。")
                )
            else:
                checks.append((field, "pass", f"{label} {value:g}，达到 {target:g} 的要求。"))
    ielts_met = bool(checks) and all(status == "pass" for _, status, _ in checks)
    toefl_met = False
    if toefl is not None:
        scale = "toefl_legacy" if toefl > 6 else "toefl"
        label = "托福旧制" if toefl > 6 else "托福新制"
        minimum = program.get(scale)
        if minimum is None:
            checks.append(("toefl", "unknown", label + "门槛尚未核实，请核对考试日期与量表。"))
        elif toefl < minimum:
            checks.append(
                ("toefl", "warning", f"{label} {toefl:g}，距要求 {minimum:g} 差 {minimum-toefl:g} 分。")
            )
        else:
            checks.append(
                ("toefl", "pass", f"{label} {toefl:g}，达到 {minimum:g}，请另核考试日期和形式。")
            )
            toefl_met = True
    met = bool(ielts_met or toefl_met)
    for field, status, message in checks:
        if status != "pass" and (met or waived):
            continue
        add(field, status, message)
    if met:
        if program.get("ielts_min") is None and ielts_met and not toefl_met:
            add("ielts_min", "unknown", "已比对雅思总分，暂无可比较的单项门槛。")
        return 10
    if waived:
        add("moi", "unknown", "英语授课背景可能适用豁免，仍需核实授课证明及院系政策。")
        return 0
    if not checks:
        add(
            "english",
            "unknown",
            program.get("english_policy") or "语言要求或可比成绩不完整，请核对豁免条件。",
        )
    return -10 if any(s == "warning" for _, s, _ in checks) else 0


HONOURS_LABELS = {
    "first": "一等荣誉",
    "upper_second": "二等甲级荣誉",
    "lower_second": "二等乙级荣誉",
    "second": "二等荣誉",
    "third": "三等荣誉",
    "ordinary": "普通学位",
}


def _academic(program, profile, add):
    # A partial rule must not turn a school's general guidance into a binding cutoff.
    if program.get("academic_grade_min") != "B" or program.get("honours_min") != "second":
        avg = _number(profile.get("gpa"))
        scale = _number(profile.get("gpa_scale"))
        value = f"你的均分为 {avg:g}/{scale:g}。" if avg is not None and scale else ""
        add(
            "academic", "unknown", value + "暂未取得适用于你评分制的最低均分依据，请核对学位与先修课程。"
        )
        return

    grade, honours = profile.get("academic_grade"), profile.get("honours")
    if grade in ("A+", "A", "A-", "B+", "B"):
        add("academic", "pass", f"平均成绩 {grade}，达到常规成绩条件。请另核学位与先修课程。")
        return
    if honours in ("first", "upper_second", "lower_second", "second"):
        add("academic", "pass", f"{HONOURS_LABELS[honours]}，达到常规成绩条件。请另核学位与先修课程。")
        return

    gaps = []
    if grade in ("B-", "C+", "C", "C-", "D", "F"):
        gaps.append(f"平均成绩 {grade}，低于 B。")
    if honours in ("third", "ordinary"):
        gaps.append(f"{HONOURS_LABELS[honours]}，低于二等荣誉。")
    if not gaps:
        add(
            "academic",
            "unknown",
            "常规成绩条件为平均 B 或二等荣誉及以上。请按成绩单填写其中一项，不按 GPA 换算。",
        )
        return
    add(
        "academic",
        "warning",
        "".join(gaps)
        + "平均 B 或二等荣誉及以上满足其一即可。请向项目核实同等资格或其他特殊路径是否适用。",
    )


def _mcomp_tests(program, profile, gre, gmat, add):
    total_min = program["gre_min"]
    writing_min = program["gre_writing_min"]
    gmat_min = program["gmat_min"]
    writing = _number(profile.get("gre_writing"))
    verify = "请另核考试版本及适用入学季。印度院校毕业生可另核 GATE 路径。"
    if gre is None and gmat is None and writing is None:
        add(
            "tests",
            "warning",
            f"尚未填报成绩。GRE 总分至少 {total_min:g} 且写作至少 {writing_min:g}，或 GMAT 至少 {gmat_min:g}。"
            + verify,
        )
        return
    if gre is not None and gre >= total_min and writing is not None and writing >= writing_min:
        add("tests", "pass", f"GRE 总分 {gre:g}、写作 {writing:g}，达到所列分数要求。" + verify)
        return
    if gmat is not None and gmat >= gmat_min:
        add("tests", "pass", f"GMAT {gmat:g}，达到所列分数要求。" + verify)
        return

    details = []
    below = False
    if gre is not None or writing is not None:
        for label, score, minimum in (("GRE 总分", gre, total_min), ("GRE 写作", writing, writing_min)):
            if score is None:
                details.append(f"{label}要求 {minimum:g}，尚未填写。")
            elif score < minimum:
                below = True
                details.append(f"{label} {score:g}，距 {minimum:g} 差 {minimum - score:g} 分。")
            else:
                details.append(f"{label} {score:g}，达到 {minimum:g} 的要求。")
    elif gmat is not None:
        details.append(f"另一途径要求 GRE 总分至少 {total_min:g} 且写作至少 {writing_min:g}。")
    if gmat is not None:
        below = True
        details.insert(0, f"GMAT {gmat:g}，距 {gmat_min:g} 差 {gmat_min - gmat:g} 分。")
    else:
        details.append(f"也可提交 GMAT，所列分数要求为 {gmat_min:g}。")
    add("tests", "warning" if below else "unknown", "".join(details) + verify)


def _tests(program, profile, add):
    policy = program.get("test_policy")
    if not policy:
        add("tests", "unknown", "GRE / GMAT 政策待核实。")
        return
    gre, gmat = _number(profile.get("gre")), _number(profile.get("gmat"))
    if not program.get("test_required"):
        add("tests", "info", policy)
        return
    if program.get("slug") == "nus-mcomp" and all(
        program.get(field) is not None for field in ("gre_min", "gre_writing_min", "gmat_min")
    ):
        _mcomp_tests(program, profile, gre, gmat, add)
        return
    if not gre and not gmat:
        add("tests", "warning", policy + "尚未填报，需核对是否适用例外。")
        return
    thresholds = [
        (score, program.get(key)) for score, key in [(gre, "gre_min"), (gmat, "gmat_min")] if score
    ]
    below = all(bar and score < bar for score, bar in thresholds)
    # A GRE total cannot confirm the writing subscore or prove that an exception applies.
    add(
        "tests",
        "warning" if below else "unknown",
        policy + ("当前总分低于所列要求。" if below else "仍需核实考试版本和分项。"),
    )


def applicable_cycle(program, profile):
    year = re.search(r"20\d{2}", str(profile.get("intake") or ""))
    other = profile.get("target_degree") not in (None, "", "授课型硕士", "尚未确定")
    return not other and (not year or year[0] in str(program.get("cycle") or ""))


def match_program(program: dict, profile: dict) -> dict:
    """Score the stated preferences, not the student's admission chances."""
    checks = []
    score = 50

    def add(field, status, message, points=0):
        nonlocal score
        checks.append(dict(field=field, status=status, message=message))
        score += points

    for field, options, label in [
        ("country", profile.get("regions") or profile.get("countries"), "地区"),
        ("field", profile.get("fields"), "方向"),
    ]:
        if options:
            options = [options] if isinstance(options, str) else options
            ok = program[field].casefold() in {str(v).strip().casefold() for v in options}
            add(
                field,
                "pass" if ok else "warning",
                label + ("符合偏好。" if ok else "不在意向范围。"),
                15 if ok else -15,
            )

    if not applicable_cycle(program, profile):
        add(
            "cycle",
            "unknown",
            "尚未核验你选择的学位类型或入学批次。已暂停套用该轮截止日，以下匹配仅供参考。",
        )
    if program["status"] == "conflict":
        add("cycle", "warning", "学校公开资料存在不一致，请确认适用批次。")
    score += _language(program, profile, add)
    budget = _number(profile.get("budget"))
    if budget is not None:
        cost = program.get("tuition")
        if not cost or program.get("tuition_basis") != "total" or not program.get("tuition_currency"):
            add("budget", "unknown", "暂无核实的全程学费，无法直接比较预算。")
        elif str(profile.get("budget_currency")).upper() != program["tuition_currency"]:
            add("budget", "unknown", "预算与学费币种不同，暂不折算。")
        else:
            ok = cost <= budget
            gap = f"{program['tuition_currency']} {abs(cost-budget):,.2f}"
            msg = f"全程学费在预算内，余量为 {gap}。" if ok else f"全程学费超出预算 {gap}。"
            add("budget", "pass" if ok else "warning", msg, 10 if ok else -10)
    if not program.get("next_deadline"):
        add("deadline", "unknown", "暂无核实的后续截止日期。")
    _tests(program, profile, add)

    work = _number(profile.get("work_months"))
    required = program.get("work_months_min")
    preferred = program.get("work_months_preferred")
    if required is not None:
        if work is None:
            add("work", "unknown", f"要求 {required} 个月工作经验，尚未填写。")
        elif work < required:
            add("work", "fail", f"工作经验距 {required} 个月的必要条件差 {required-work:g} 个月。", -15)
        else:
            add("work", "pass", "工作年限达到要求，另核相关性。")
    elif preferred and work is not None and work < preferred:
        add("work", "info", f"工作经验距偏好的 {preferred} 个月差 {preferred-work:g} 个月，非硬性门槛。")
    elif program.get("work_policy"):
        add("work", "info", program["work_policy"])
    if program.get("requirements"):
        add("degree", "info", program["requirements"])
    else:
        add("degree", "unknown", "学位与先修要求待核实。")
    _academic(program, profile, add)
    return dict(
        score=max(0, min(score, 100)),
        tier="unknown",
        eligible=False if any(c["status"] == "fail" for c in checks) else None,
        reasons=[c["message"] for c in checks if c["status"] in ("pass", "info")],
        risks=[c["message"] for c in checks if c["status"] in ("fail", "warning")],
        unknowns=[c["message"] for c in checks if c["status"] == "unknown"],
        checks=checks,
    )
