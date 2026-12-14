# 采集与发布 QS 硕士目录

从仓库根目录运行。此工具不读取用户数据库、浏览器资料或邮箱。学校清单在 [qs2027.json](../../server/catalog/qs2027.json)，先按照[榜单核对步骤](../qs-ranking/README.md)确认年度与并列名次。

## 官网收集

使用 Python 3.12，依赖来自 server/requirements.txt 的 httpx 和 beautifulsoup4。启动新一轮时用新的缓存目录。中断后可直接重跑相同步骤，已下载页面会继续复用，文件中保留首次获取时间。

~~~sh
python3 -m venv .venv
.venv/bin/python -m pip install -r server/requirements.txt
mkdir -p .runtime
if [ -d .runtime/qs-public ]; then mv .runtime/qs-public ".runtime/qs-public-$(date +%s)"; fi
.venv/bin/python tools/qs-catalog/fetch.py >.runtime/qs-directory.log
.venv/bin/python tools/qs-catalog/related.py >.runtime/qs-faculties.log
.venv/bin/python tools/qs-catalog/detail.py >.runtime/qs-details.log
.venv/bin/python tools/qs-catalog/extract.py
~~~

- 入口为 directories.txt 中的公开校方目录或站点地图。学校之间可并行，单校串行，限制大小、超时、跳转域与速率。仅访问 HTTPS，禁止登录、代理绕过和提交表单。按站点读取 robots.txt，访问受限或解析失败时检查日志。
- related.py 查伯明翰大学学院列表及隆德大学分页。detail.py 从学校站点地图筛选详情页并处理爱丁堡分页。复查轮次时更新年份、分页上限和目录入口。失效链接、改版和被限制的目录需要逐校处理。失败记录可在三个日志中搜索 ERROR。
- extract.py 只从学校提供的项目文本、学位限定目录或详情页提取。没有标题的路径不生成项目。每条保留来源、链接、学位及采集日期。部分学位使用校方缩写，混合文凭课程只收录带硕士选项的行。日期指目录采集日，不代表开放申请。

## 合并校验

按各工具说明生成以下文件，缓存和原始网页均留在 Git 之外。部分项目源是人工查录，更新时同样需要校对。

| 地区 | 操作说明 | 输入目录 |
| --- | --- | --- |
| 通用官网目录 | 以上四步 | .runtime/qs-public |
| 美加 | [北美](../qs-north-america/README.md) | .runtime/qs-na |
| 中国内地及台湾 | [中文及国际生目录](../qs-china/README.md) | .runtime/qs-china |
| 日本与韩国 | [日韩](../qs-jk/README.md) | .runtime/qs-jk |
| 牛津、杜伦、UCD | [英爱](../qs-uk/README.md) | .runtime/qs-uk |
| 华威、乌普萨拉、PSL | [补充项目](../qs-add/README.md) | .runtime/qs-add |
| ANU、Monash、UQ、NUS | [澳新](../qs-pacific/README.md) | .runtime/qs-pacific |
| KCL、马来亚、索邦 | [专项](../qs-more/README.md) | .runtime/qs-more |

~~~sh
.venv/bin/python tools/qs-catalog/publish.py
.venv/bin/python tools/qs-catalog/coverage.py
(cd server && ../.venv/bin/python -m pytest tests/test_world_catalog.py tests/test_workspace.py -k 'world or public_master')
(cd desktop && npm test)
~~~

每个输入目录包含 programs.json 数组。必填 domain、name、degree、url、source、fetched。发布前核对院校主域、HTTPS、条数变化和样例。相同院校的规范化名称与学位相同则取一条，港新人工核对库按名称或官网项目链接优先。通用目录仅发布学校与课程基础信息。字段核验、成绩匹配和截止日仍使用原核验库。已移除项目不再列入新搜索，保留旧标识查询供收藏及申请历史使用。

发布操作只替换本地快照。新快照经审阅和测试后随应用或服务部署，不在用户登录时向学校发起请求。单校数量下降超过 15%、总量下降约 3%、缺少输入或院校时停止发布。补齐缺口后可以重跑合并。数量警报无法替代逐校逐年核查。
