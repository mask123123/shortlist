"""Offline regression tests for data provenance and non-predictive matching."""

from datetime import date
import unittest

from . import _catalog, get_program, list_programs, match_program
from .audit import audit
from .verify import Reader, domain

DAY = date(2026, 12, 14)


class CatalogTests(unittest.TestCase):
    def test_simplified_chinese_display_names(self):
        rows = _catalog(DAY)
        for p in rows.values():
            self.assertRegex(p["name_zh"], r"[\u4e00-\u9fff]")
            self.assertNotIn("name_zh", p["verified_fields"])
        self.assertEqual(rows["hkust-msba"]["name"], "MSc in Business Analytics")
        self.assertEqual(rows["hkust-msba"]["name_zh"], "商业分析理学硕士")
        self.assertIn("金融与智能科技方向", rows["cityu-msc-bis"]["name_zh"])

    def test_scope_and_review_integrity(self):
        result = audit(as_of=DAY)
        self.assertEqual(result["errors"], [])
        self.assertEqual(result["programs"], 106)
        self.assertEqual(result["regions"], {"Hong Kong": 87, "Singapore": 19})
        self.assertEqual(len(result["schools"]), 8)
        self.assertEqual(result["with_upcoming_deadline"], 82)

        self.assertEqual(result["sources"], 118)
        self.assertEqual(result["status"], dict(verified=62, partial=32, conflict=3, unavailable=9))

        self.assertEqual(result["verified_fields"]["requirements"], 77)
        self.assertEqual(result["verified_fields"]["academic_grade_min"], 5)
        self.assertEqual(result["verified_fields"]["honours_min"], 5)
        self.assertEqual(result["verified_fields"]["gre_writing_min"], 1)

    def test_grades_are_alternatives_only_for_explicit_programme_routes(self):
        rows = _catalog(DAY)
        expected = {"cuhk-msc-" + name for name in ("finance", "marketing", "ie", "mae", "seem")}
        for field in ("academic_grade_min", "honours_min"):
            self.assertEqual({slug for slug, p in rows.items() if p.get(field)}, expected)
        for slug in expected:
            p = rows[slug]
            self.assertEqual((p["academic_grade_min"], p["honours_min"]), ("B", "second"))
            self.assertEqual(p["status"], "verified")
            self.assertIn("二者择一", p["requirements"])
            self.assertIn("专业或类似资格", p["requirements"])
            evidence = [
                e for e in p["evidence"]
                if e["field"] in ("requirements", "academic_grade_min", "honours_min")
            ]
            self.assertEqual(len(evidence), 3)
            self.assertEqual(len({(e["url"], e["quote"]) for e in evidence}), 1)
            for fact in evidence:
                self.assertEqual(fact["status"], "verified")
                self.assertEqual(domain(fact["url"]), "cuhk.edu.hk")
                self.assertIn("Second Class", fact["quote"])
                self.assertIn("average grade", fact["quote"])
        self.assertIn("全日制", rows["cuhk-msc-finance"]["requirements"])
        self.assertNotIn("work_months_preferred", rows["cuhk-msc-finance"]["verified_fields"])
        self.assertIn("相关背景", rows["cuhk-msc-ie"]["requirements"])
        self.assertIn("项目偏好", rows["cuhk-msc-mae"]["requirements"])
        self.assertIn("工商管理", rows["cuhk-msc-seem"]["requirements"])

    def test_mcomp_test_routes_share_one_source(self):
        p = _catalog(DAY)["nus-mcomp"]
        self.assertEqual((p["gre_min"], p["gre_writing_min"], p["gmat_min"]), (320, 3.5, 650))
        facts = [
            e for e in p["evidence"]
            if e["field"] in ("gre_min", "gre_writing_min", "gmat_min", "test_policy")
        ]
        self.assertEqual(len(facts), 4)
        self.assertEqual(len({(e["url"], e["quote"]) for e in facts}), 1)
        self.assertIn("3.5 (analytical)", facts[0]["quote"])
        self.assertIn("GATE", facts[0]["quote"])
        self.assertIn("印度高校毕业生", p["test_policy"])

    def test_cityu_entry_scope_and_new_scale(self):
        programs = _catalog(DAY)
        ai, cs = programs["cityu-msc-ai"], programs["cityu-msc-cs"]
        for p in (ai, cs):
            self.assertEqual(p["status"], "partial")
            self.assertEqual(p["next_deadline"], "2027-05-31")
            self.assertEqual((p["ielts"], p["toefl"], p["toefl_legacy"]), (6, 4, 79))
            self.assertIn("六级 450", p["english_policy"])
            self.assertIn("英语面试", p["english_policy"])
            self.assertIn("信息技术工作经验", p["requirements"])
            self.assertNotIn("work_months_min", p["verified_fields"])
            self.assertIsNone(p["tuition"])
            self.assertEqual(p["audit"]["status"], "restricted_or_unknown_robots")
            sources = {domain(e["url"]) for e in p["evidence"] if e["status"] == "verified"}
            self.assertEqual(sources, {"cityu.edu.hk"})
        self.assertIn("扎实信息技术", ai["requirements"])
        self.assertNotIn("扎实信息技术", cs["requirements"])
        ds = programs["cityu-msc-ds"]
        self.assertEqual((ds["ielts"], ds["toefl"], ds["toefl_legacy"]), (6.5, 4.5, 79))
        self.assertEqual(ds["courses"][0]["type"], "core")
        self.assertNotIn("英语面试", ds["english_policy"])

    def test_cityu_electrical_options_and_local_cutoff(self):
        for slug in ("cityu-msc-cie", "cityu-msc-eee"):
            p = _catalog(DAY)[slug]
            self.assertEqual((p["tuition"], p["tuition_basis"]), (279000, "total"))
            self.assertIn("418,500", p["tuition_text"])
            self.assertIn("1.5 年", p["structure"])
            self.assertEqual(p["status"], "verified")
            day = date(2027, 2, 28)
            self.assertEqual(_catalog(day, "23:58")[slug]["next_deadline"], "2027-02-28")
            self.assertIsNone(_catalog(day, "23:59")[slug]["next_deadline"])

    def test_read_is_isolated(self):
        view = list_programs()
        view[0]["evidence"].clear()
        self.assertTrue(get_program(view[0]["slug"])["evidence"])
        self.assertIsNone(get_program("not-a-real-program"))

    def test_historical_data_cannot_schedule_reminders(self):
        p = _catalog(DAY)["nus-msba"]
        self.assertTrue(
            any(e["field"] == "deadlines" and e["status"] == "unverified" for e in p["evidence"])
        )
        self.assertEqual(p["status"], "unavailable")
        self.assertIsNone(p["next_deadline"])
        self.assertFalse(p["deadlines"])
        self.assertIsNone(p["tuition"])

    def test_full_time_and_local_deadline(self):
        p = _catalog(DAY)["hkust-msba"]
        self.assertEqual(p["tuition"], 415000)
        self.assertEqual(p["next_deadline"], "2027-01-10")
        self.assertEqual(_catalog(date(2027, 1, 11))["hkust-msba"]["next_deadline"], "2027-02-28")
        self.assertIsNone(_catalog(date(2027, 3, 2))["hkust-msc-mech"]["next_deadline"])
        hku = _catalog(DAY)["hku-msc-ba"]
        self.assertIn("拟定", hku["tuition_text"])
        self.assertEqual(hku["tuition"], 468000)
        self.assertEqual(hku["next_deadline"], "2027-02-26")
        self.assertIsNone(_catalog(date(2027, 2, 26), "12:00")["hku-msc-ba"]["next_deadline"])

    def test_conflict_retains_disjoint_information(self):
        p = _catalog(DAY)["ntu-msc-fin-eng"]
        self.assertEqual(p["status"], "conflict")
        self.assertTrue(
            any(e["field"] == "start_month" and e["status"] == "conflict" for e in p["evidence"])
        )
        self.assertNotIn("start_month", p)
        self.assertIsNone(p["tuition"])
        self.assertEqual(p["next_deadline"], "2027-01-31")

    def test_ielts_components(self):
        program = get_program("hkust-msba")
        result = match_program(program, dict(ielts=6, ielts_min=4.5))
        checks = {c["field"]: c for c in result["checks"]}
        self.assertIn("差 0.5 分", checks["ielts"]["message"])
        self.assertIn("差 1 分", checks["ielts_min"]["message"])
        self.assertEqual(checks["tests"]["status"], "info")
        self.assertIsNone(result["eligible"])
        result = match_program(program, dict(ielts=7))
        self.assertTrue(any("最低单项" in note for note in result["unknowns"]))

    def test_toefl_or_moi(self):
        program = get_program("hkust-msba")
        for option in [dict(toefl=4.5), dict(toefl=80), dict(english_medium=True)]:
            result = match_program(program, dict(ielts=5.5, ielts_min=5, **option))
            self.assertEqual(result["risks"], [])
        self.assertTrue(match_program(program, dict(toefl=79))["risks"])

    def test_currency_and_fee_basis(self):
        for slug, currency in [
            ("polyu-msc-dsa", "HKD"),
            ("cuhk-msc-math", "HKD"),
            ("ntu-msc-business-analytics", "HKD"),
            ("cityu-msc-bda", "HKD"),
        ]:
            p = get_program(slug)
            result = match_program(p, dict(budget=5000, budget_currency=currency))
            self.assertTrue(
                any(c["field"] == "budget" and c["status"] == "unknown" for c in result["checks"])
            )
        result = match_program(
            get_program("ntu-msc-business-analytics"), dict(budget=75000, budget_currency="SGD")
        )
        self.assertTrue(any("210.00" in r for r in result["risks"]))

    def test_preferences_do_not_become_hard_filters(self):
        result = match_program(get_program("polyu-msc-ba"), dict(work_months=4, gpa=3.7, gpa_scale=4))
        self.assertIsNone(result["eligible"])
        self.assertEqual(result["tier"], "unknown")
        self.assertTrue(any("8 个月" in item for item in result["reasons"]))
        self.assertFalse(any("工作" in item for item in result["risks"]))

    def test_rules_without_network(self):
        self.assertIsNone(domain("https://www.hku.hk.example.com/test"))
        self.assertIsNone(domain("https://site.example@www.hku.hk"))
        reader = Reader()
        reader.request = lambda _: (200, "<html>Access denied</html>")
        self.assertFalse(reader.allowed("https://www.hku.hk/"))
        reader = Reader()
        reader.request = lambda _: (200, "User-agent: *\nDisallow: /private/")
        self.assertFalse(reader.allowed("https://www.hku.hk/private/course"))
        self.assertTrue(reader.allowed("https://www.hku.hk/course"))
