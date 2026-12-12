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
