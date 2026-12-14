"""Published alternative requirements and non-persistent profile simulations. Offline only."""

import catalog
from test_workspace import client, signup


def grade_program():
    return catalog.get_program("cuhk-msc-mae")


def computing_program():
    return catalog.get_program("nus-mcomp")


def check(result, field):
    [entry] = [item for item in result["checks"] if item["field"] == field]
    assert result["eligible"] is None and result["tier"] == "unknown"
    return entry


def test_academic_routes_are_alternatives():
    program = grade_program()
    for grade in ("A+", "A", "A-", "B+", "B"):
        result = catalog.match_program(program, {"academic_grade": grade, "honours": "ordinary"})
        item = check(result, "academic")
        assert item["status"] == "pass" and f"平均成绩 {grade}，达到常规成绩条件" in item["message"]
        assert "低于" not in item["message"]
    for honours in ("first", "upper_second", "lower_second", "second"):
        result = catalog.match_program(program, {"academic_grade": "F", "honours": honours})
        item = check(result, "academic")
        assert item["status"] == "pass" and "荣誉，达到常规成绩条件" in item["message"]
        assert "低于" not in item["message"]


def test_no_gpa_inference_or_disqualification():
    program = grade_program()
    unknown = catalog.match_program(program, {"gpa": 4, "gpa_scale": 4})
    item = check(unknown, "academic")
    assert item["status"] == "unknown" and "不按 GPA 换算" in item["message"]
    for grade in ("B-", "C+", "C", "C-", "D", "F"):
        result = catalog.match_program(program, {"academic_grade": grade, "honours": "third"})
        item = check(result, "academic")
        assert item["status"] == "warning" and item["message"] in result["risks"]
        assert f"平均成绩 {grade}，低于 B" in item["message"]
        assert "三等荣誉，低于二等荣誉" in item["message"] and "特殊路径" in item["message"]
        assert result["score"] == unknown["score"]
    for data in ({"academic_grade": "C"}, {"honours": "ordinary"}):
        assert check(catalog.match_program(program, data), "academic")["status"] == "warning"


def test_older_and_partial_catalog_rules_stay_unconfirmed():
    for missing in ("honours_min", "academic_grade_min"):
        partial = grade_program()
        del partial[missing]
        item = check(
            catalog.match_program(
                partial, {"academic_grade": "B", "honours": "first", "gpa": 3.8, "gpa_scale": 4}
            ),
            "academic",
        )
        assert item["status"] == "unknown" and "3.8/4" in item["message"]
    older = computing_program()
    del older["gre_writing_min"]
    result = catalog.match_program(older, {"gre": 330, "gre_writing": 4})
    assert check(result, "tests")["status"] == "unknown"


def test_gre_gap_in_each_component_and_incomplete_route():
    program = computing_program()
    for profile, status, messages in [
        (
            {"gre": 310, "gre_writing": 3},
            "warning",
            ["GRE 总分 310，距 320 差 10 分", "GRE 写作 3，距 3.5 差 0.5 分"],
        ),
        ({"gre": 320, "gre_writing": 0}, "warning", ["GRE 写作 0，距 3.5 差 3.5 分"]),
        ({"gre": 320}, "unknown", ["GRE 写作要求 3.5，尚未填写"]),
        ({"gre_writing": 3.5}, "unknown", ["GRE 总分要求 320，尚未填写"]),
        ({"gmat": 640}, "warning", ["GMAT 640，距 650 差 10 分", "GRE 总分至少 320"]),
        ({}, "warning", ["尚未填报", "写作至少 3.5"]),
    ]:
        item = check(catalog.match_program(program, profile), "tests")
        assert item["status"] == status
        for fragment in messages + ["另核考试版本及适用入学季", "GATE"]:
            assert fragment in item["message"]


def test_gre_or_gmat_suppresses_unmet_alternative():
    program = computing_program()
    for profile, expected in [
        ({"gre": 320, "gre_writing": 3.5, "gmat": 600}, "GRE 总分 320、写作 3.5"),
        ({"gre": 310, "gre_writing": 2, "gmat": 650}, "GMAT 650"),
        ({"gmat": 650}, "GMAT 650"),
    ]:
        result = catalog.match_program(program, profile)
        item = check(result, "tests")
        assert item["status"] == "pass" and expected + "，达到所列分数要求" in item["message"]
        assert "另核考试版本及适用入学季" in item["message"] and "GATE" in item["message"]
        assert "差 " not in item["message"]


def test_profile_values_clearing_and_validation(client):
    signup(client)
    good = {"academic_grade": "B+", "honours": "lower_second", "gre_writing": 3.5}
    for value in (0, 6, "3.5"):
        result = client.put("profile", json={**good, "gre_writing": value}).raise_for_status().json()
        assert result["gre_writing"] == float(value)
    for bad in [
        {"academic_grade": "A*"},
        {"honours": "honours"},
        {"gre_writing": False},
        {"gre_writing": -0.5},
        {"gre_writing": 6.5},
        {"gre_writing": 3.25},
    ]:
        assert client.put("profile", json=bad).status_code == 422
        assert client.post("matches", json={"profile": bad}).status_code == 422
    saved = client.get("profile").json()
    assert all(saved[k] == v for k, v in good.items())
    for empty in (None, "", "  "):
        client.put("profile", json=good).raise_for_status()
        client.put("profile", json={k: empty for k in good}).raise_for_status()
        cleared = client.get("profile").json()
        assert all(cleared[k] is None for k in good)


def test_profile_simulation_does_not_change_saved_academic_details(client):
    def statuses(rows):
        indexed = {row["slug"]: row["match"] for row in rows}
        for suffix in ("finance", "ie", "mae", "marketing", "seem"):
            yield check(indexed["cuhk-msc-" + suffix], "academic")["status"]
        yield check(indexed["nus-mcomp"], "tests")["status"]

    signup(client)
    original = {"academic_grade": "B-", "honours": "ordinary", "gre": 310, "gre_writing": 3}
    saved = client.put("profile", json=original).raise_for_status().json()
    assert list(statuses(client.get("programs").raise_for_status().json())) == ["warning"] * 6
    for changes, expected in [
        ({"honours": "lower_second", "gre": 320, "gre_writing": 3.5}, "pass"),
        ({"academic_grade": "B", "gmat": 650}, "pass"),
        ({"academic_grade": None, "honours": "", "gre": 320, "gre_writing": ""}, "unknown"),
    ]:
        sim = client.post("matches", json={"profile": changes}).raise_for_status().json()
        assert list(statuses(sim)) == [expected] * 6
        assert client.get("profile").json() == saved
    assert list(statuses(client.get("programs").raise_for_status().json())) == ["warning"] * 6
