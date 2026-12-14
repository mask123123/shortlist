# 牛津、杜伦及都柏林大学学院硕士目录

在仓库根目录运行，需 Python 3.11+、curl 和 uv。

```sh
uv run --no-project --with-requirements tools/qs-uk/requirements.txt python tools/qs-uk/collect.py --fetch
uv run --no-project --with-requirements tools/qs-uk/requirements.txt python tools/qs-uk/check.py
```

省略 --fetch 可从 .runtime/qs-uk/ 的已有缓存重建。抓取会间隔 2 秒。生成的 programs.json 和 schools.json 留在该目录，供检查后导入。

- UCD 解析公开课程目录自己加载的表格，筛选授课与研究型研究生中的硕士授予学位，保留带有专业代码的官方详情链接。同名称同学位的不同学习方式合并。未覆盖没有显示明确授予学位的记录。
- 杜伦使用 apps.dur.ac.uk 的 2026–27 年项目手册。院系页为 source，项目条例 PDF 为 url。换学年后需复核手册路径。
- 牛津使用 oxford.json 收录的部分院系列表。只解析明确含学位名的条目，保留各系给出的详情链接。大学主站链接仅作跳转，抓取时不访问主站。
- 各校均标为部分收录。fetched 为获取日期，是否在该申请季开放仍需核实。
