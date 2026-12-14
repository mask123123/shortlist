# 美国和加拿大硕士目录

以 server/catalog/qs2027.json 中的学校名称、国家和域名为准。sources.json 为各校目录、实际使用的页面和覆盖范围。references.json 是从学校公开目录或官方项目页人工核对的补充记录，用于普林斯顿、密歇根安娜堡、阿尔伯塔及 Harvard Extension School。这些记录需要人工复查，重新运行不会更新补充记录的日期。

在仓库根目录运行，需 Python 3.11+、curl 和 uv。

```sh
uv run --no-project --with-requirements tools/qs-north-america/requirements.txt python tools/qs-north-america/collect.py --fetch
uv run --no-project --with-requirements tools/qs-north-america/requirements.txt python tools/qs-north-america/check.py
```

首次联网刷新会逐页访问各校公开目录。华盛顿大学的西雅图校区需要逐院系获取，额外间隔 3 秒。省略 --fetch 可从已有缓存重建。下载失败的来源会缺失。请在合并前检查学校条目数的变化，确认后再导入。运行结果留在 .runtime/qs-na/，不会自动改写应用数据。

- programs.json 用 school、domain、name、degree 区分专业及学位。source 是目录或手册，url 优先项目页，若没有已确认的校内链接则返回依据页。fetched 是获取记录的 UTC 日期。
- schools.json 逐校给出目录、范围、条目数和部分收录状态。目录里可能含本校学生限定路径、联读项目、研究方向和在读学位。招生状态、轮次、资格和截止时间仍需按申请季查证。
- 麦吉尔和宾州州立使用 2026–27 年手册。哥大工学院部分来自 2026 年 MS Express 项目表。版本变更后要复核链接和解析器。
