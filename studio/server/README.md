# Shortlist 申请服务

本目录使用 Python 3.12、FastAPI、SQLAlchemy 2 和 Alembic。所有命令在 `server/` 下运行。应用入口是 `main:app`，本机交互式接口说明见 [Swagger UI](http://127.0.0.1:18378/docs)。

## 本机运行

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
export INVITE_CODE="$(.venv/bin/python -c 'import secrets;print(secrets.token_urlsafe(24))')"
.venv/bin/uvicorn main:app --host 127.0.0.1 --port 18378
```

邀请码由启动环境持有。既有用户可继续登录。禁用共享码并取消签名密钥后关闭注册。上方命令每次执行都会更换邀请码。向团队分发时请使用部署环境的密钥管理功能。Docker 使用 scripts/beta.sh issue 24 可签发绑定邮箱、24 小时到期的专属码，签名密钥与共享码独立。只允许专属邀请时，在 .runtime/env 中设置 ALLOW_SHARED_INVITE=false 并重建。仅凭码不能注册到其他邮箱，同邮箱只能建一个账号。更换签名密钥后仍未使用的旧码失效。服务不发送邀请。账号支持修改密码并撤销其他登录和 MCP 授权，暂不支持邮件找回。

| 配置项 | 作用 |
| --- | --- |
| `DATABASE_URL` | 默认是当前目录的 `app.db`。本机 SQLite 启动时自动执行迁移。也支持 `postgresql://` 和 `postgresql+psycopg://`，使用 psycopg 3 |
| `ALLOWED_ORIGINS` | 逗号分隔的浏览器来源，包括协议和端口。默认仅有 `http://127.0.0.1:18377` 与 `http://localhost:18377`。生产环境设为实际站点来源 |
| `COOKIE_SECURE` | 仅供本机 HTTP 开发时默认为 false。部署 HTTPS 时设为 true |
| `INVITE_CODE` | 开放注册时使用的随机邀请码 |

在 PostgreSQL 上发布时，先备份数据库，配置连接串，再在单个部署进程中完成迁移。升级成功后再启动应用服务。数据库应通过私有连接访问。

```sh
.venv/bin/alembic upgrade head
.venv/bin/alembic check
.venv/bin/uvicorn main:app --host 127.0.0.1 --port 18378
```

建议由同源网关代理 `/api/v1/`。生产网关应启用 HTTPS、可信代理来源、统一登录限流、请求体大小限制和脱敏日志。内置登录限流仅覆盖单进程，每个客户端地址每分钟最多保留 15 次失败或未完成的注册、登录和改密请求，成功后释放这次额度。若多名用户经同一代理访问，需正确配置代理的真实客户端地址。保留 5 MiB 的邮件导入额度，其他写入请求的应用层上限为 512 KiB。数据库包含档案、来源摘录、文书及邮件摘要，需保护存储、备份与访问权限。

## 接口行为

所有路径都以 `/api/v1` 开头。除了健康检查、注册、登录、注销，业务接口要求有效会话。密码使用 Argon2id，HTTP-only Cookie 持有随机会话标识，数据库仅保存标识的 SHA-256 摘要。会话有效期 14 天，注销时撤销当前会话。接口只返回账号本人的记录，其他账号的私有记录按未找到处理。

- `PUT /profile` 合并提交的字段，传 null 清空可选项。档案邮箱可独立于登录邮箱。`POST /matches` 的 profile 仅覆盖本次模拟，不写回档案。匹配结果供筛选参考。
- `GET /programs` 汇总本地项目、匹配检查、收藏状态与关联申请。`POST /applications` 按账号和项目 slug 去重。申请大阶段、递交、材料、缴费、面试和录取结果相互独立。
- `POST /documents` 仅收元数据、可选文件哈希和大小。传 document_id 新建同组版本，旧申请继续引用原版。使用 `PUT /applications/{id}/documents/{document_id}` 显式切换版本。同一类型的不同组可共存。
- `POST /recommenders` 和 `POST /offers` 维护跟进记录。服务不会向推荐人发信、接受录取或付款。日历汇总任务、申请、推荐报告和录取期限，start 与 end 均包含当日。日期和时刻使用香港与新加坡当地时间，操作时间戳使用 UTC。
- `PATCH /essays/{id}` 支持传 version 防止覆盖他人或另一标签页的新版本。过期时返回 409。版本列表包含当前版本。删除申请会删除其任务、推荐记录、录取记录与材料绑定，保留材料元数据、文书、记忆及邮件。直接删除文书会一并删除该文书的全部版本。
- `POST /inbox/import` 使用 `Content-Type: message/rfc822` 和单个 .eml 文件的原始字节。应用在当前服务器内存中解析，不连接邮箱、不访问邮件里的链接、不保存原件和附件。其数据库记录包含主题、发件人、邮件时间、最多 500 字符的正文摘要、分类、任务草稿与去重标识。若运行在远程服务器，导入会将原件发送至该服务器。分类与申请匹配使用规则推断，日期仅识别带年份的明确期限。请核对后再调用 `POST /inbox/{id}/task`。已建立的任务可独立编辑，删除邮件会保留任务。
- `POST /automations/run` 仅接受 action 字段。briefing 汇总逾期事项和含今天在内的七天安排。favorite_deadlines 为已收藏、尚未递交并有核实日期的项目生成任务，同一项目和截止日只创建一次。执行历史存储运行时的摘要与条目。可随时手动运行。每日计划默认关闭。

## 每日计划

`GET /automations/schedules` 返回当前账号的两项计划和各自最近十次计划执行记录。`PUT /automations/schedules/{action}` 只接受 `briefing` 或 `favorite_deadlines`，请求体示例为 `{"time":"09:00","enabled":true}`。时间使用香港时间（UTC+8）的 24 小时制。暂停时将 enabled 设为 false。计划只会生成站内简报或创建任务，不连接第三方邮箱、模型或学校网站。

- 开启或修改时，若已到点且今日尚未运行，会补跑当天。改时、暂停和恢复都不会重复执行已有记录的当日计划。错过的往日不追补。
- 文件版 SQLite 在应用运行时每 30 秒检查一次，登录或恢复会话时也会检查本账号的计划。关闭桌面应用后不在后台继续运行。
- PostgreSQL 部署在迁移后单独启动 `.venv/bin/python -m scheduler`，使用与 API 相同的 DATABASE_URL。加 `--once` 可立即执行一次检查并退出，有失败时返回非零。该命令会处理全部开启且已到期的计划。
- PostgreSQL 多进程通过行锁跳过运行中的计划，数据库对每项计划的本地日期实施唯一约束。任务写入与执行结果在同一事务提交，业务失败撤销本次写入并保留脱敏失败记录，可由用户手动重试。数据库暂时不可用时，未能提交的执行将在后续轮询重试。

## 验证

```sh
.venv/bin/pytest -q
.venv/bin/pytest -q --postgres
```

默认测试使用内存或临时文件 SQLite。第二条命令要求 Docker 可用，每次单独创建 PostgreSQL 17.6 Alpine 容器，只绑定回环地址的随机端口，各用例使用独立测试数据库，检查迁移、模型一致性与回退。测试结束后自动移除本次临时容器，不连接已有用户库。

## 辅导技能与模型

`GET /api/v1/coaching` 返回当前账号的技能、安装状态、模拟余额、解锁流水和最近 100 次运行。六项内置技能使用固定规则，不读取本机技能目录或执行用户提交的代码。模拟账户初始 100 点，不与实际支付账户关联。首次解锁扣除对应的模拟点数，重复解锁、停用或重新安装不再扣点。

- `POST /api/v1/coaching/skills/{id}` 接受 unlock、install、enable、disable、uninstall。解锁归属于账号，安装与启用状态按 writer、interview、planner 助手分别保存。
- `POST /api/v1/coaching/run` 指定 skill_id 和 assistant。设置 trial 为 true 仅检查预设样例，不会调用模型。正式运行仅处理本次提交的 text，最多 20,000 字符。运行日志只存时间、技能、助手、模式、试用标记和结果状态，不存输入和回复。
- 默认只使用内置规则。可选模型需先由部署者显式设置环境变量，再由用户在 `PATCH /api/v1/coaching/settings` 中启用提供商，并在本次请求中同时确认 use_model 与 consent。模型仅获得内置建议与问题，不会收到学生原文或档案。前端可用标识表示环境配置齐全，实际模型状态在执行时检查。
- Ollama 需设置 `OLLAMA_ENABLED=true` 和 `OLLAMA_MODEL`，仅访问后端本机 127.0.0.1 端口 11434。使用前须先在本机装好模型。服务会检查本机模型信息，不代为下载，也不会自动切换到其他提供商。
- 远程模型使用 Nebius Token Factory（OpenAI 兼容接口，默认 `https://api.tokenfactory.nebius.com/v1`，模型 `openai/gpt-oss-120b`）。部署环境设置 `NEBIUS_API_KEY` 后才能选择，可用 `NEBIUS_BASE_URL`、`NEBIUS_MODEL_ID` 覆盖；也接受主仓库在 Railway 上使用的旧别名 `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL`。未设置密钥时只运行内置规则。真实模型调用可能产生第三方费用，独立于模拟点数。密钥只通过部署环境注入。测试使用内存 HTTP 替身，不依赖真实凭据。

## 本机邮箱导入和恢复演练

请参阅[运维说明](OPERATIONS.md)，其中列出了终端只读导入、合成数据恢复验证和部署边界。
