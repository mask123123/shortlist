# Atria

**当前目标**　让学生打开 Mac 就能看清申请进度、下一件待办和最近截止日，点一下进入对应申请。[查看 0.3.1 验收标准与后续优先级](docs/GOALS.md)。

Atria 沿用 Shortlist 的应用标识及资料目录，Mac 上的应用文件名仍为 Shortlist.app。

面向研究生申请的邀请制工作台。Mac 独立版、Web 和手机端共用项目目录与申请服务。港新选校库覆盖 8 所学校的 106 个项目，另设 [QS 2027 全球前 100 硕士目录](docs/beta/QS.md)，含并列名次共 102 所。项目收录和当季招生条件核验分开处理。

[录取动态](docs/beta/XHS.md)支持批量导入小红书分享资料，也可以接入获授权的第三方 JSON 数据源。

日常开发与可构建源码位于 `main`，通过审阅的版本合入 `stable`。默认不启用收费模型，不附带现成账户、邀请凭据或样例学生数据库。

## 界面语言 · Display language

Mac、Web 和手机端支持简体中文、英语和跟随系统。点击登录页或工作台的地球图标即可切换。个人文件、邮件和学校网页保留原文，翻译界面无需模型密钥。

Choose **English**, **简体中文** or **System default** using the globe on the sign-in screen or in your workspace. The setting is local to each device or browser. Shortlist keeps your essays, email and source documents in their original language.

## 快速开始

### 在本机用 Docker 启动

安装 Docker Compose v2，在仓库根目录执行以下命令。

```sh
scripts/beta.sh up
scripts/beta.sh invite
```

打开 [本机工作台](http://127.0.0.1:18379/)，用终端显示的邀请码创建账号。首次启动会在本机生成随机配置。请勿共享终端截图或提交 `.runtime/`。停用共享邀请码后，可用 `scripts/beta.sh issue 24` 签发邮箱专属码。使用 `scripts/beta.sh down` 停止该工作台，保留本机数据卷。

Compose 工程名为 `shortlist-studio`。默认仅监听回环地址。请先确认端口可用，同一 Mac 上的桌面独立版使用另一套本地账号和数据库。

### 构建 Mac 独立版

在 Apple 芯片 Mac 安装 Node.js 24、uv、Python 3.12、Git、Chrome 和命令行开发工具。从仓库根目录运行以下命令。

```sh
(cd desktop && npm ci)
scripts/package-mac.sh
scripts/package-dmg.sh
```

脚本以当前 Git 提交为输入，输出位于 `~/.local/share/shortlist/releases/<提交号前 12 位>/`。本机构建使用临时签名，未做分发签名和公证。安装后从「Atria → 查看内测邀请码」创建本机账号。升级前请备份已有工作台。

[Mac 使用指南](docs/beta/MAC.md) · [桌面构建与备份](desktop/README.md) · [手机端开发](mobile/README.md)

## 一次申请怎么走

1. 在「个人档案」选择文件夹，核对提取的背景信息。材料会分类，文书和录取通知书可在对应模块继续处理。
2. 在「选校」查看成绩要求、缺项和来源。假设成绩只用于模拟匹配。收藏项目，建立申请清单和截止日提醒。
3. 在文书工作室按项目维护版本，整理推荐信、面试与补充材料。按需授权邮箱、GitHub 或模型。
4. Mac 版「网申浏览器」可只读打开官网，也可使用辅助网申。逐页核对选填，声明和附件由本人处理。递交会再次确认，付款已禁用。请以学校回执为准。
5. 在申请记录和 Offer 中维护状态、回复时间与后续任务。

## 目录

| 路径 | 内容 |
| --- | --- |
| [desktop](desktop/) | Electron 外壳、独立服务、钥匙串接入和网申浏览器 |
| [web](web/) | Next.js 界面和同源 API 转发 |
| [server](server/README.md) | FastAPI、SQLite / PostgreSQL、迁移和计划任务 |
| [server/catalog](server/catalog/REVIEW.md) | 项目快照、事实来源、匹配规则与官网变更检查 |
| [mobile](mobile/README.md) | Expo 手机端和 API 客户端 |
| [tools/shortlist-mcp](tools/shortlist-mcp/README.md) | Codex 的限时授权和撤销 |
| [tools/shortlist-github](tools/shortlist-github/README.md) | 私有仓库备份及写作线索工具 |
| [perf](perf/README.md) | 合成账号的本机容量测试 |

## 测试与资料边界

```sh
(cd server && uv venv --python 3.12 && uv pip install -r requirements.txt && .venv/bin/python -m pytest -q)
(cd web && npm ci && npm run typecheck)
(cd desktop && npm ci && npm test && npm run test:desktop)
(cd mobile && npm ci && npm run typecheck && npm test)
scripts/check-beta.sh
```

最后一条命令使用临时 Docker 工程、合成账号和本机 Chrome，结束后清理测试工程。网申测试只使用本机拦截的模拟页面。详细说明见[运维与恢复](server/OPERATIONS.md)。

- 原始附件默认留在导入设备。档案字段、来源摘录、文书和进度会写入当前工作台。使用远程工作台或模型前，请核对接收范围。
- API Key、邮箱授权码、登录凭据和私人服务地址均应由使用者在自己的设备或部署环境中配置。不要将它们写入源码、说明文件或提交记录。
- 只用合成资料做测试。不要提交运行目录、真实文书、邮件、数据库、个人截图、备份或安装包。
