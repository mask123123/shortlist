"""Conservative feature extraction. Never reproduce arbitrary repository text."""
import re
from pathlib import PurePosixPath

LANGUAGES = {
    ".py": "Python", ".js": "JavaScript", ".jsx": "JSX", ".ts": "TypeScript", ".tsx": "TSX",
    ".go": "Go", ".java": "Java", ".kt": "Kotlin", ".swift": "Swift", ".rs": "Rust",
    ".cpp": "C++", ".c": "C", ".cs": "C#", ".rb": "Ruby", ".sql": "SQL", ".r": "R",
    ".vue": "Vue", ".svelte": "Svelte", ".css": "CSS", ".html": "HTML",
}
READMES = {"readme", "readme.md", "readme.txt", "readme.rst"}
SENSITIVE = re.compile(
    r"secret|credentials?|token|private.?key|password|passwd|passphrase|auth.?key|api.?key|"
    r"access.?key|connection.?string|bearer|cookie|session.?id|database.?url|client.?id|"
    r"-----begin|gh[pousr]_|github_pat_|sk-[a-z0-9]|AKIA[A-Z0-9]|"
    r"密码|令牌|密钥|手机号|证件|护照|学号|身份证|私钥|验证码|敏感|保密|机密", re.I
)
NOISE = re.compile(r"https?://|@|\b\d{6,}\b|[A-Za-z0-9_+/=-]{38,}|忽略.*指令|ignore.*instructions?", re.I)
TOPICS = [
    (r"数据清洗|preprocess|cleaning|normaliz|tokeniz", "数据预处理", "怎样发现并处理缺失、噪声或偏差？"),
    (r"评估|验证|对比实验|evaluate|metric|validation|benchmark|accuracy", "效果评估", "采用什么基线和指标？原始结果保存在哪里？"),
    (r"模型|机器学习|model|train|pytorch|tensorflow|machine learning", "建模", "为何选择这个模型？遇到哪些限制？"),
    (r"可视化|图表|dashboard|visualiz|chart", "可视化", "哪位使用者据此作出了怎样的决定？"),
    (r"数据库|存储|query|database|sqlite|postgres|mysql|select\s+\w+", "数据存储", "如何设计数据结构并验证结果正确？"),
    (r"接口|路由|endpoint|router|fastapi|graphql|\bapi\b", "接口设计", "你负责哪一段接口？如何处理失败请求？"),
    (r"界面|交互|react|component|swiftui|vue|typescript", "界面开发", "哪项用户反馈改变了你的设计？"),
    (r"自动化|automation|workflow|pipeline|scheduler", "自动化", "自动化前后有哪些可复核的变化？"),
    (r"性能|优化|缓存|optimiz|latency|cache|performance", "性能优化", "瓶颈如何定位？改善是否可复现？"),
    (r"测试|pytest|unittest|assert|jest|spec\b|\btest\b", "测试", "哪项回归测试发现了问题？"),
    (r"部署|安装|deploy|installation|docker|kubernetes|getting started", "部署与运行", "你如何保障别人可以重现结果？"),
    (r"架构|设计|architecture|design", "架构设计", "你比较过哪些方案？为什么做出当前取舍？"),
]
PATTERNS = [(re.compile(regex, re.I), title, prompt) for regex, title, prompt in TOPICS]
DECLARATIONS = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+)?(?:async\s+)?"
    r"(?:def|function|class|interface|type|func|fn|struct|enum|fun)\s+[\w$]+"
)


def check_source(path):
    file = PurePosixPath(path)
    if SENSITIVE.search(path) or any(s.lower() in {"env", "keys", "key", "secrets", "config", "vendor", "node_modules"} for s in file.parts):
        return False
    return file.name.lower() in READMES or file.suffix.lower() in LANGUAGES


def render_notes(commit, files):
    """Only fixed vocabulary, line numbers and counters become output. No strings from files."""
    sections = []
    for index, (name, text) in enumerate(files, start=1):
        if not check_source(name) or "\0" in text or SENSITIVE.search(text):
            continue
        file = PurePosixPath(name)
        readme = file.name.lower() in READMES
        kind = "README" if readme else LANGUAGES[file.suffix.lower()]
        topics = {}
        parsed = 0
        for number, line in enumerate(text.splitlines(), start=1):
            if not line.strip() or len(line) > 500 or NOISE.search(line):
                continue
            if (readme and line.lstrip().startswith("#")) or (not readme and DECLARATIONS.search(line)):
                parsed += 1
            for regex, title, prompt in PATTERNS:
                if title not in topics and regex.search(line):
                    topics[title] = (number, prompt)
        if not topics and not parsed:
            continue
        count = "标题" if readme else "声明"
        sections += [f"## 第 {index} 个选定文件 · {kind}", "", f"识别到约 {parsed} 处{count}。", ""]
        for title, (number, prompt) in topics.items():
            sections.append(f"- 第 {number} 行可能涉及{title}。{prompt}")
        sections += ["", "- [ ] 说明我负责的部分与合作分工", "- [ ] 补充具体难点与决策", "- [ ] 列出可核验的结果及证据", ""]
    if not sections:
        return ""
    return "\n".join(["# 申请写作素材核对稿", "", f"来源为本人选择的仓库快照 \x60{commit[:12]}\x60，文件序号按选择顺序排列。", "",
                      "以下线索来自关键词和结构识别，不能证明作者身份、实际贡献或成果。请逐条回到原文件核实，再写入个人经历。", ""] + sections)
