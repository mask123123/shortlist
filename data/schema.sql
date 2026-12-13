-- 金工 / 金数硕士项目数据库
-- 所有数据来自各项目官网等公开页面，每个字段都配有来源 URL 和数据年份。

CREATE TABLE IF NOT EXISTS programs (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    slug                    TEXT UNIQUE NOT NULL,   -- 例如 cmu-mscf
    school                  TEXT NOT NULL,
    program_name            TEXT NOT NULL,
    degree                  TEXT,                   -- MFE / MSCF / MS Math Finance ...
    field                   TEXT,                   -- discipline, e.g. Quantitative Finance, Computer Science
    country                 TEXT,
    city                    TEXT,
    department              TEXT,                   -- 所在学院或系
    duration_months         REAL,
    stem_designated         INTEGER,                -- 1 是, 0 否, NULL 未知
    official_url            TEXT,
    notes                   TEXT
);

-- 录取画像（按年份）
CREATE TABLE IF NOT EXISTS admissions_stats (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    program_id              INTEGER NOT NULL REFERENCES programs(id),
    cohort_year             TEXT,                   -- 例如 "Class of 2026" 或 "Fall 2025 entering"
    applicants              INTEGER,
    admits                  INTEGER,
    acceptance_rate         REAL,                   -- 0-1
    class_size              INTEGER,
    avg_gpa                 REAL,
    avg_gre_quant           REAL,
    pct_international       REAL,                   -- 0-1
    pct_female              REAL,                   -- 0-1
    avg_age                 REAL,
    source_url              TEXT,
    retrieved_at            TEXT,
    notes                   TEXT
);

-- 就业结果（按年份）
CREATE TABLE IF NOT EXISTS employment_stats (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    program_id              INTEGER NOT NULL REFERENCES programs(id),
    graduating_year         TEXT,
    employed_at_graduation  REAL,                   -- 0-1
    employed_3_months       REAL,                   -- 0-1
    employed_6_months       REAL,                   -- 0-1
    median_base_salary_usd  REAL,
    mean_base_salary_usd    REAL,
    median_signing_bonus_usd REAL,
    top_employers           TEXT,                   -- 逗号分隔
    top_roles               TEXT,
    source_url              TEXT,
    retrieved_at            TEXT,
    notes                   TEXT
);

-- 学费与申请信息（按申请季）
CREATE TABLE IF NOT EXISTS application_info (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    program_id              INTEGER NOT NULL REFERENCES programs(id),
    application_cycle       TEXT,                   -- 例如 "Fall 2027 entry"
    tuition_total_usd       REAL,                   -- 全程学费，换算成美元
    tuition_original        TEXT,                   -- 原币种原文，例如 "£45,300"
    deadlines               TEXT,                   -- JSON 数组：[{"round":"R1","date":"2026-11-01"}]
    decision_timeline       TEXT,                   -- 放榜时间说明
    gre_gmat_policy         TEXT,                   -- required / optional / waived ...
    english_test_policy     TEXT,
    prerequisites           TEXT,                   -- 先修课要求
    application_fee_usd     REAL,
    source_url              TEXT,
    retrieved_at            TEXT,
    notes                   TEXT
);

-- 课程安排（按申请季）
CREATE TABLE IF NOT EXISTS curriculum (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    program_id              INTEGER NOT NULL REFERENCES programs(id),
    total_credits           TEXT,                   -- 原文，例如 "30 units" / "180 credits"
    structure               TEXT,                   -- 一句话：核心课 / 选修 / 毕业项目或论文
    courses                 TEXT,                   -- JSON 数组：[{"name":"Optimization","type":"core"}]
    source_url              TEXT,
    retrieved_at            TEXT,
    notes                   TEXT
);

-- 社区报告的 offer（开赛后由用户提交或粘贴，AI 结构化）
CREATE TABLE IF NOT EXISTS offer_reports (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    program_id              INTEGER REFERENCES programs(id),
    application_cycle       TEXT,
    result                  TEXT,                   -- admit / reject / waitlist / interview
    reported_date           TEXT,
    undergrad_major         TEXT,
    undergrad_tier          TEXT,
    gpa                     REAL,
    gre_quant               REAL,
    background_summary      TEXT,
    source                  TEXT,                   -- user_submission / user_paste
    created_at              TEXT DEFAULT (datetime('now'))
);

-- 校友点评
CREATE TABLE IF NOT EXISTS reviews (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    program_id              INTEGER NOT NULL REFERENCES programs(id),
    author_handle           TEXT,
    graduation_year         TEXT,
    rating_overall          INTEGER,                -- 1-5
    pros                    TEXT,
    cons                    TEXT,
    body                    TEXT,
    created_at              TEXT DEFAULT (datetime('now'))
);
