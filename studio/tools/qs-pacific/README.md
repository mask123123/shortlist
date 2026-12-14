# 澳洲与新加坡院校公开硕士目录

在仓库根目录使用 Python 3.12、server 的依赖、web 的 Playwright 和 Chrome。每次采集先查看目标站公开的 robots 规则，遇到访问限制停止检查该站，禁止使用登录信息或绕过访问控制。

```sh
node tools/qs-pacific/directories.cjs anu
node tools/qs-pacific/directories.cjs nus
python3 tools/qs-pacific/handbook.py
python3 tools/qs-pacific/queensland.py
python3 tools/qs-pacific/export.py
```

前四个命令分别采集学校目录，最后一个命令在本地整理 `.runtime/qs-pacific/programs.json`。输出字段为学校、项目名、学位、域名、链接、来源和采集时间。目录证据只能证明项目在该来源中出现，不能证明当季开放申请、学费或招生条件。

- [ANU 学位目录](https://programsandcourses.anu.edu.au/catalogue)搜索 Master 并展开公开结果。保留 2027 项目中明确标注硕士的研究及研究生项目。相同名称的不同学位代码单独保存，便于复核。
- [NUS 项目目录](https://study.nus.edu.sg/programme)勾选授课、研究两类硕士，逐页读取学校公开展示的名称与链接。按学位名称再筛一次，排除 Juris Doctor。该目录没有限定单一入学季。
- [Monash 独立教学手册](https://handbook.monash.edu/robots.txt)公开了站点地图。检查 2027 年 6、7 系列及两个已知旧代码，按页面标题筛选。每次请求至少间隔一秒，使用 `--resume` 可以继续当次采集。未访问受限的 www.monash.edu。代码范围以外仍可能有遗漏。
- UQ 使用[商经法](https://about.uq.edu.au/faculties-institutes/bel/study)、[健康医学](https://about.uq.edu.au/faculties-institutes/hmbs/study)、[人文社科](https://hass.uq.edu.au/postgraduate-coursework-programs)、[工科](https://www.eait.uq.edu.au/study-plans/postgraduate)与[科学教学计划](https://planner.science.uq.edu.au/postgraduate-programs)。复查时部分站点返回 403，当前批次只采用此前允许读取并已获取的页面，可通过 `--offline` 重新提取。保留目录列出的官方目标链接，未请求受限的 study.uq.edu.au。部分学院和研究型项目仍缺失。

刷新前检查年份、学位代码范围和目录布局。已跳过、访问受限或部分完成的结果都不应当作全校完整清单。
