# QS 2027 全球大学排名校验

[QS 官方前 100 名表格](https://www.topuniversities.com/qs-top-uni-wur) 于 2026-12-14 核对。按全球排名数值 ≤100 取数，保留并列第 100 名的两所学校，共 102 所。使用 [IvyPath](https://www.ivypath-advisory.com/ranking/qs-world/) 和 [UKPASS](https://www.ukpass.org/ranking/index-1-0-0.html) 交叉核对。应用采用本地化中文校名、规范英文名与学校官网主域名。QS 排名不能作为专业开设或录取条件的依据。

保留获准使用的 QS 表格副本为 UTF-8 JSON，每行一个三元组，例如 `[["1", "Massachusetts Institute of Technology (MIT)", "Cambridge,United States"], …]`。在仓库根目录执行 `python3 tools/qs-ranking/verify.py /path/to/qs2027-table.json`。脚本逐条比对学校、名次及国家或地区，允许并列名次内的顺序变化。官网链接和中文名需另行人工核对。

官方页面可能滚动至下一版，更新时须先核对榜单年份并保留现有年度快照。新版单独建立数据文件，复核域名、名称别名与并列学校总数。校验脚本只读，不会覆盖已有数据。
