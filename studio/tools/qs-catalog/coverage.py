"""Regenerate the human-readable, per-university coverage ledger."""

import json
from collections import Counter
from pathlib import Path

from fetch import SCHOOLS


def write():
    rows = [
        r
        for r in json.loads(Path("server/catalog/masters.json").read_text())
        if not r.get("archived")
    ]
    count = Counter(r["domain"] for r in rows)
    distinct = Counter(
        d for d, _ in {(r["domain"], r["name"].casefold()) for r in rows}
    )
    collected = sum(bool(r["fetched"]) for r in rows)
    report = f"""# QS 2027 硕士目录

在「选校中心」点击「QS 全球前 100」，可选地区、学校或输入中英文关键词。选择「收藏」或「加入申请清单」只会修改自己的工作台。外部链接打开前请核对学校和招生年份。

按 [QS 2027 官方排名](https://www.topuniversities.com/student-info/choosing-university/worlds-top-100-universities) 名次 ≤100 取数，含并列共 {len(SCHOOLS)} 所。共 {len(rows):,} 条在列记录，其中 {collected:,} 条来自本次官网目录、手册和公开索引整理，{len(rows) - collected} 条沿用港新库原有标识。学校数按名次统计，项目数按同校名称和学位去重。不同招生通道、方向或学位可能有单独条目。按同校名称完全相同再合并会得到 {sum(distinct.values()):,} 个名称，也不能据此推算独立学位总数。

**所有学校均为部分收录。** 部分目录只覆盖特定学院、国际生、英语授课、校内升读或继续教育项目。部分目录仍为 2026 学年，榜单年份与入学年相互独立。每条记录提供校方来源。网站改版、链接失效、研究型与授课型混合、专业改名、跨校学位和未列入目录的项目仍需人工校对。

本次只将检索条目加入全球目录。港新 106 个项目原有的官网监控及核验规则保持独立，未核验的成绩要求、学费、截止日不生成硬性判断或提醒。[收集、抽查与更新流程](../../tools/qs-catalog/README.md)列出工具与地区说明。

| QS | 学校 | 地区 | 在列记录 | 最近采集 | 校方来源示例 |
| ---: | --- | --- | ---: | --- | --- |
"""
    for d, s in SCHOOLS.items():
        entries = [x for x in rows if x["domain"] == d and x["fetched"]]
        url = next(
            (x["source"] for x in entries if ".xml" not in x["source"]),
            entries[0]["url"],
        )
        if ".xml" in url:
            url = entries[0]["url"]
        report += f"| {s['rank']} | [{s['zh']}]({s['url']}) | {s['country']} | {count[d]} | {max(x['fetched'] for x in entries)} | [查看]({url.replace('(', '%28').replace(')', '%29').replace(' ', '%20')}) |\n"
    Path("docs/beta/QS.md").write_text(report)


if __name__ == "__main__":
    write()
