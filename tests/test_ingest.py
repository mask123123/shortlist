import json
import httpx

from advisor import ingest

ROW = {"slug": "test-mscs", "school": "Test University", "program_name": "MS in CS", "degree": "MS",
       "field": "Computer Science", "country": "UK", "city": "London", "url": "https://test.ac.uk/mscs"}

MAIN = """<html><nav><a href="/apply">How to apply</a></nav><h1>MSc Computer Science</h1>
<p>A world-leading programme with brilliant people.</p>
<p>Tuition fee (overseas): £38,700 for the full programme.</p></html>"""
APPLY = "<html><p>Application deadline: 15 January 2027 (Round 2).</p><p>IELTS 7.0 required.</p></html>"


def transport(request: httpx.Request) -> httpx.Response:
    body = {"/mscs": MAIN, "/apply": APPLY}.get(request.url.path)
    if body is None:
        return httpx.Response(404, text="nope")
    return httpx.Response(200, text=body, headers={"content-type": "text/html"})


async def test_ingest_one_end_to_end(monkeypatch, tmp_path):
    monkeypatch.setattr(ingest, "CACHE", tmp_path)
    seen = {}

    async def fake_llm(system, messages, max_tokens=400, **kw):
        seen["text"] = messages[0]["content"]
        return {
            "is_program_page": True, "duration_months": 12,
            "application": {"deadlines": [{"round": "Round 2", "date": "2027-01-15"},
                                          {"round": "bogus", "date": "1999-01-01"}],
                            "tuition_amount": 38700, "tuition_currency": "GBP",
                            "tuition_original": "£38,700 (overseas)", "english_test_policy": "IELTS 7.0"},
            "admissions": {"avg_gpa": 9.1},  # implausible on a 4.0 scale: dropped
            "evidence": {"deadlines": "15 January 2027"},
        }

    monkeypatch.setattr(ingest.llm, "chat_json", fake_llm)
    async with httpx.AsyncClient(transport=httpx.MockTransport(transport)) as c:
        seed = await ingest.ingest_one(ROW, c)

    # the subpage was followed and only relevant lines were sent
    assert "15 January 2027" in seen["text"] and "£38,700" in seen["text"]
    assert "brilliant people" not in seen["text"]
    # validation
    assert seed["application"]["deadlines"] == [{"round": "Round 2", "date": "2027-01-15"}]
    assert seed["application"]["tuition_total_usd"] == round(38700 * 1.27)
    assert "admissions" not in seed
    assert seed["field"] == "Computer Science"


async def test_dead_page_returns_none(monkeypatch, tmp_path):
    monkeypatch.setattr(ingest, "CACHE", tmp_path)
    async with httpx.AsyncClient(transport=httpx.MockTransport(transport)) as c:
        assert await ingest.ingest_one({**ROW, "url": "https://test.ac.uk/gone"}, c) is None


COURSE_MAIN = """<html><a href="/msba/curriculum">Curriculum</a><a href="/msba/apply">Apply</a>
<h1>MS in Business Analytics</h1><p>Application deadline: 5 January 2027.</p></html>"""
COURSE_LIST = """<html><h2>Core courses</h2><ul><li>Optimization Methods</li><li>Data Mining</li></ul>
<h2>Electives</h2><ul><li>Pricing Analytics</li></ul><p>Total: 36 units.</p></html>"""


def course_transport(request: httpx.Request) -> httpx.Response:
    body = {"/msba": COURSE_MAIN, "/msba/curriculum": COURSE_LIST, "/msba/apply": "<p>Apply by 5 Jan.</p>"}
    if request.url.path not in body:
        return httpx.Response(404, text="nope")
    return httpx.Response(200, text=body[request.url.path], headers={"content-type": "text/html"})


async def test_curriculum_page_is_read_and_courses_are_grounded(monkeypatch, tmp_path):
    monkeypatch.setattr(ingest, "CACHE", tmp_path)
    seen = {}

    async def fake_llm(system, messages, max_tokens=400, **kw):
        seen["text"] = messages[0]["content"]
        return {
            "is_program_page": True,
            "application": {"deadlines": [{"round": "Final", "date": "2027-01-05"}]},
            "curriculum": {"total_credits": "36 units", "structure": "Core courses plus electives.",
                           "courses": [{"name": "Optimization Methods", "type": "core"},
                                       {"name": "Data Mining", "type": "core"},
                                       {"name": "Pricing Analytics", "type": "elective"},
                                       {"name": "Quantum Marketing", "type": "elective"},  # not on the page
                                       {"name": "Data Mining", "type": "core"}]},         # duplicate
        }

    monkeypatch.setattr(ingest.llm, "chat_json", fake_llm)
    row = {**ROW, "slug": "test-msba", "url": "https://test.edu/msba"}
    async with httpx.AsyncClient(transport=httpx.MockTransport(course_transport)) as c:
        seed = await ingest.ingest_one(row, c)

    # course titles match no admissions keyword, yet the curriculum page reached the LLM
    assert "Optimization Methods" in seen["text"] and "Pricing Analytics" in seen["text"]
    cur = seed["curriculum"]
    assert [c["name"] for c in cur["courses"]] == ["Optimization Methods", "Data Mining", "Pricing Analytics"]
    assert cur["courses"][2]["type"] == "elective" and cur["total_credits"] == "36 units"
    assert seed["application"]["deadlines"] == [{"round": "Final", "date": "2027-01-05"}]


def test_no_curriculum_section_when_nothing_found():
    seed = ingest.to_seed(ROW, {"curriculum": {"courses": [{"name": "Made Up", "type": "core"}]}},
                          ROW["url"], source_text="nothing relevant here")
    assert "curriculum" not in seed


def test_assemble_validates_offline_answers(monkeypatch, tmp_path):
    monkeypatch.setattr(ingest, "EXTRACT_DIR", tmp_path)
    lst = tmp_path / "demo.csv"
    lst.write_text("slug,school,program_name,degree,field,country,city,url\n"
                   "x-msba,X Univ,MS Business Analytics,MS,Business Analytics,USA,Boston,https://x.edu/msba\n"
                   "x-mfin,X Univ,MS Finance,MS,Finance,USA,Boston,https://x.edu/mfin\n")
    d = tmp_path / "demo"
    d.mkdir()
    (d / "x-msba.txt").write_text("X Univ — MS Business Analytics (USA)\nSOURCE https://x.edu/msba\n\n"
                                  "Deadline January 15, 2027. Courses: Data Mining; Optimization")
    (d / "x-msba.json").write_text(json.dumps({
        "application": {"deadlines": [{"round": "R1", "date": "2027-01-15"}, {"round": "bad", "date": "1999-01-01"}]},
        "curriculum": {"courses": [{"name": "Data Mining", "type": "core"}, {"name": "Quantum Marketing", "type": "core"}]},
    }))
    out = tmp_path / "seed.json"
    ingest.cmd_assemble(lst, out)
    seeds = json.loads(out.read_text())
    assert [s["slug"] for s in seeds] == ["x-msba"]  # x-mfin has no answer yet
    s = seeds[0]
    assert s["official_url"] == "https://x.edu/msba"
    assert s["application"]["deadlines"] == [{"round": "R1", "date": "2027-01-15"}]
    assert [c["name"] for c in s["curriculum"]["courses"]] == ["Data Mining"]
    assert s["application"]["notes"].startswith("Extracted offline")


def test_home_student_fee_is_dropped():
    row = {"slug": "x", "school": "X", "program_name": "MSc", "field": "Finance", "country": "UK", "url": "https://x.ac.uk"}
    home = ingest.to_seed(row, {"application": {"tuition_amount": 12780, "tuition_currency": "GBP",
                                                "tuition_original": "£12,780 (Fees (UK/Ireland), annual)"}}, row["url"])
    assert home["application"]["tuition_original"] is None and home["application"]["tuition_total_usd"] is None
    intl = ingest.to_seed(row, {"application": {"tuition_amount": 31000, "tuition_currency": "GBP",
                                                "tuition_original": "£31,000 (overseas; home £12,780)"}}, row["url"])
    assert intl["application"]["tuition_original"].startswith("£31,000")


def test_home_fee_label_on_line_above_and_home_deadlines_are_dropped():
    row = {"slug": "x", "school": "X", "program_name": "MSc", "field": "Finance", "country": "UK", "url": "https://x.ac.uk"}
    text = "Fees (UK/Ireland)\n£12,780\nApply by 27 August 2027 (UK applicants); 30 July 2027 (international)"
    s = ingest.to_seed(row, {"application": {
        "tuition_amount": 12780, "tuition_currency": "GBP", "tuition_original": "£12,780",
        "deadlines": [{"round": "UK applicants", "date": "2027-08-27"},
                      {"round": "International applicants", "date": "2027-07-30"}]}}, row["url"], text)
    assert s["application"]["tuition_original"] is None
    assert s["application"]["deadlines"] == [{"round": "International applicants", "date": "2027-07-30"}]


def test_courses_from_another_programs_page_are_dropped():
    main = "https://www.manchester.ac.uk/study/masters/courses/list/04410/msc-structural-engineering/"
    assert ingest._same_program(main, main + "course-details/")
    assert not ingest._same_program(main, "https://www.manchester.ac.uk/study/masters/courses/")
    assert ingest._same_program("https://x.be/opleidingen/e/SC_51016880/diploma_omschrijving",
                                "https://x.be/opleidingen/e/SC_51016880")
    text = ("[" + main + "]\nDeadline 30 June 2027\n\n"
            "[curriculum · https://www.manchester.ac.uk/study/masters/courses/]\nHistory of Art")
    own = ingest._own_text(text, main)
    assert "History of Art" not in own and "30 June 2027" in own
