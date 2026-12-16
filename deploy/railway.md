# Shortlist 上线到 Railway

合并代码后，现有顾问服务可以继续独立运行。首次上线登录工作台需要在同一个 Railway 项目和环境里创建 Web、API、scheduler 和 PostgreSQL 服务，并配置下面的变量。保留已有顾问的域名和 Linq webhook。登录工作台准备好后再切换首页入口。

## 当前生产环境（2026-12-16）

- 顾问 `shortlist` 和登录工作台 `web` 跟踪 `main`。顾问监听 `8080`，工作台监听 `3000`。PostgreSQL 独立运行。
- `api` 和 `scheduler` 跟踪 `deploy/shortlist-backend`。首次部署时 Railway 选用了根目录的顾问镜像，导致工作台健康检查返回 404。为此，部署分支用 `app/server/Dockerfile` 的副本作为根 Dockerfile，并移除了根 `railway.toml`。**请勿把部署分支合并回 main**，以免替换顾问镜像。
- 发布后端或目录更新时，先将已审核的 `main` 改动同步到部署分支，保留上述两处差异，核对两个后端服务的 Dockerfile 路径都指向 `/app/server/Dockerfile`。在 Railway 中核对 API 的部署前命令和健康检查，以及 scheduler 的启动命令（见下文）。确认 API 迁移成功、Web 健康检查通过，再检查定时任务记录。只推送 `main` 不会更新这两个服务。

## 新环境的服务和构建目录

先创建空服务并配置变量和域名，再连接同一仓库的 `main` 分支。下面用 `advisor` 表示已有顾问服务，按实际名称替换变量引用，无需重命名。Railway 的 [Config File Path 从仓库根目录开始](https://docs.railway.com/guides/monorepo)，与 Root Directory 分开设置。

| 服务 | Root Directory | Config File Path | 访问方式 | 健康检查 |
| --- | --- | --- | --- | --- |
| advisor | `/` | `/railway.toml` | 保留现有 HTTPS 域名 | `/api/health` |
| api | `/` | `/app/server/railway.toml` | 仅私网 | `/api/v1/health` |
| web | `/app/web` | `/app/web/railway.toml` | 新增 HTTPS 域名 | `/api/v1/health` |
| scheduler | `/` | `/app/server/railway.scheduler.toml` | 常驻后台进程，无域名 | 无 HTTP 探针，核对执行记录 |
| Postgres | Railway PostgreSQL | 无 | 仅私网 | API 查询 users 表验证连接 |

API 需要仓库根目录下的 `data/programs.db`。配置文件指定 `app/server/Dockerfile`，构建时把目录库放到 `/catalog/programs.db`，单独保留有核验记录的项目。Web 的健康检查经 Next.js 转发到 API。使用镜像自带的启动命令，检查控制台没有旧命令或 Dockerfile 路径覆盖。两个 Python 服务都读取 `PORT` 并在系统支持时监听 IPv4 和 IPv6。

## 连接顺序

以下示例采用 [Railway 变量引用](https://docs.railway.com/variables/reference)。先为 Web 分配域名，确认已有顾问的实际监听端口。示例将顾问和 API 的 `PORT` 都显式设为 `8000`，Web 为 `3000`。若顾问已固定使用其他端口，请保留原值并确保域名的目标端口和变量引用一致。自定义域名请把对应的公网引用替换为实际 HTTPS 地址，不带路径或末尾斜杠。

### 1. 数据和密钥

- 备份现有顾问的 SQLite 数据库并核对持久卷和 `DB_PATH`。新部署用单副本、挂载 `/data`、`DB_PATH=/data/advisor.db`。已有数据需沿用原位置，切勿用空卷覆盖。App 账号、档案和已保存的文书版本单独存放在 PostgreSQL。为它启用备份。
- 创建两个值不同的 Railway 共享变量。`WORKSPACE_BRIDGE_KEY` 仅供 API 和顾问引用，`AUTH_PROXY_KEY` 仅供 Web 和 API 引用。生成随机值可运行 `openssl rand -hex 32`。为不同密钥分别运行，勿复用、写入 Git 或传给浏览器。
- 保留顾问已有的 `APP_HASH_SECRET` 和 `PROFILE_SHARE_KEY`。若从未配置，前者至少 32 字符，后者必须为 64 位十六进制。替换已有密钥会影响用户识别或导致已授权的资料无法解密。
- API 需单独设置 `INVITE_CODE` 才能用共享邀请码注册。也可按 [账号说明](../app/server/README.md) 设置 `INVITE_SIGNING_KEY` 和 `ALLOW_SHARED_INVITE=false`，只允许限时专属邀请。两者都不设置会关闭注册，已有账号仍可登录。

### 2. API

在 API 服务的变量编辑器中填写以下内容。把 `Postgres` 换成实际的[数据库服务名](https://docs.railway.com/databases/postgresql)，使用私网连接串。确认域名变量已经解析。

```dotenv
PORT=8000
DATABASE_URL=${{Postgres.DATABASE_URL}}
COOKIE_SECURE=true
AUTH_PROXY_KEY=${{shared.AUTH_PROXY_KEY}}
ALLOWED_ORIGINS=https://${{web.RAILWAY_PUBLIC_DOMAIN}}
ADVISOR_ORIGIN=http://${{advisor.RAILWAY_PRIVATE_DOMAIN}}:${{advisor.PORT}}
ADVISOR_PUBLIC_URL=https://${{advisor.RAILWAY_PUBLIC_DOMAIN}}
WORKSPACE_BRIDGE_KEY=${{shared.WORKSPACE_BRIDGE_KEY}}
```

[部署前命令](https://docs.railway.com/deployments/pre-deploy-command) 在 API 镜像中执行 `python railway_predeploy.py`。它先检查 PostgreSQL、Cookie、域名和联动密钥，再执行 Alembic 升级到 head。失败时查看 API 的部署日志，修正后重试。不要在 Web 或顾问服务重复执行迁移。需要模型辅助时仅在 API 服务端另设 `NEBIUS_API_KEY` 和 `NEBIUS_MODEL_ID`。

### 3. 每日计划服务 scheduler

等 API 迁移成功，再创建独立的常驻服务 `scheduler`，使用上表的配置文件。检查启动命令为 `python -m scheduler`，副本数为 1，关闭 Serverless 休眠。它与 API 共用镜像和同一个数据库，不需要公开域名、HTTP 健康检查、Cron、配对密钥或第二次迁移。仅设置以下连接变量。

```dotenv
DATABASE_URL=${{Postgres.DATABASE_URL}}
```

进程每 30 秒按香港时间检查已开启的每日简报和收藏提醒。首次运行时也会检查当日已到期的计划。没有到期任务时日志可以为空。若服务停止，数据库中的未来计划仍会保存，但到点不会自动执行。暂停或回滚数据库前先停止该进程，待 API 迁移和验证完成后恢复。

### 4. Web

```dotenv
PORT=3000
AUTH_PROXY_KEY=${{shared.AUTH_PROXY_KEY}}
API_ORIGIN=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}
```

打开 Web 的 HTTPS 地址，确认 `/api/v1/health` 返回 200。用虚构账号验证注册、退出和重新登录，再查看项目列表。浏览器只请求 Web 同源的 `/api/v1/`，服务间的 `/api/v1/internal/` 路由由 Web 拒绝转发。无需在 Web 配置数据库地址、Linq 凭据或联动密钥。

让浏览器直接访问 Railway 的 Web 公网入口。Railway 自动提供 `RAILWAY_ENVIRONMENT_ID`，其[公网网关会覆盖访客提交的 X-Real-IP](https://station.railway.com/questions/express-trust-proxy-1-can-railway-in-66578809)。Web 只对该入口提供的单个 IP 签名，API 验签后按地址限制登录、注册和改密。不要让外部用户绕过公网网关直接访问容器。若再加反向代理，先确认网关看到的仍为访客地址。共享公网 IP 的用户仍共用额度。

Web 和 API 的 `AUTH_PROXY_KEY` 必须相同且至少 32 字符，不能使用 `NEXT_PUBLIC_` 前缀。更新时同步部署两端。若认证请求出现 403 或 503，核对密钥和公网入口，避免输出真实 IP、签名或密钥。API 的 `/api/v1/health` 检查不覆盖登录链路。

### 5. 顾问和 iMessage

保留现有的 `LINQ_API_KEY`、`LINQ_WEBHOOK_SECRET`、`LINQ_PHONE`、公开地址、模型和赛事配置。确认 Linq 对应的签名 webhook 仍指向顾问域名的 `/webhooks/linq`。设置好上文的独立密钥后，添加以下变量。正式服务保持本机模拟通道关闭。

```dotenv
PORT=8000
WORKSPACE_URL=https://${{web.RAILWAY_PUBLIC_DOMAIN}}
WORKSPACE_API_ORIGIN=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}
WORKSPACE_BRIDGE_KEY=${{shared.WORKSPACE_BRIDGE_KEY}}
SHORTLIST_LOCAL_PAIRING=0
```

## 验收与回退

1. 顾问的 `/` 和 `/api/health` 返回 200。首页的申请工作台进入登录版，免登录体验仍指向 `/workspace/`。核对顾问和 App 均有完整的院校目录。
2. 由授权测试者主动私聊发送 `LINK`，在 Web 设置中使用一次性配对码，勾选地区、预算、方向、成绩和一个项目的实时进度。确认 `START` 能读取已保存的选校偏好。修改并保存预算，再次发送 `START`，无需重新配对。
3. 改变测试项目的状态后用 `STATUS` 核对。通过 `UNLINK` 或 Web 解除绑定，确认共享已撤销，公开 `/api/turns` 没有配对码和档案内容。健康检查本身无法证明真实消息收发。
4. 在测试账号开启两分钟后的每日简报，关闭页面。到期后多等一次轮询，在 scheduler 日志确认 `completed=1 failed=0`，重新打开计划页检查当日仅有一条成功记录。完成后关闭测试计划。
5. 若登录版出现问题，先在顾问服务移除 `WORKSPACE_URL` 并重新部署，首页将回到免登录入口。该动作仅切换入口。按需回滚 Web/API 到与当前数据库版本兼容的镜像。保留数据库、密钥及持久卷，不自动降级或清空用户数据。

## 本地复核镜像

在仓库根目录运行。数据库回归会创建并移除临时 PostgreSQL 17.6 容器，仅使用合成数据。

```sh
docker build -t shortlist-advisor .
docker build -f app/server/Dockerfile -t shortlist-api .
docker build -t shortlist-web app/web
docker run --rm --network none shortlist-api python -c 'import catalog; print(len(catalog.list_programs()))'
(cd app/server && .venv/bin/python -m pytest -q --postgres)
```
