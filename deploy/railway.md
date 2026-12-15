# Shortlist 上线到 Railway

合并代码后，现有顾问服务可以继续独立运行。首次上线登录工作台需要在同一个 Railway 项目和环境里创建 Web、API 和 PostgreSQL 服务，并配置下面的变量。保留已有顾问的域名和 Linq webhook。登录工作台准备好后再切换首页入口。

## 服务和构建目录

先创建空服务并配置变量和域名，再连接同一仓库的 `main` 分支。下面用 `advisor` 表示已有顾问服务，按实际名称替换变量引用，无需重命名。Railway 的 [Config File Path 从仓库根目录开始](https://docs.railway.com/guides/monorepo)，与 Root Directory 分开设置。

| 服务 | Root Directory | Config File Path | 访问方式 | 健康检查 |
| --- | --- | --- | --- | --- |
| advisor | `/` | `/railway.toml` | 保留现有 HTTPS 域名 | `/api/health` |
| api | `/` | `/app/server/railway.toml` | 仅私网 | `/api/v1/health` |
| web | `/app/web` | `/app/web/railway.toml` | 新增 HTTPS 域名 | `/api/v1/health` |
| Postgres | Railway PostgreSQL | 无 | 仅私网 | API 查询 users 表验证连接 |

API 需要仓库根目录下的 `data/programs.db`。配置文件指定 `app/server/Dockerfile`，构建时把目录库放到 `/catalog/programs.db`，单独保留有核验记录的项目。Web 的健康检查经 Next.js 转发到 API。使用镜像自带的启动命令，检查控制台没有旧命令或 Dockerfile 路径覆盖。两个 Python 服务都读取 `PORT` 并在系统支持时监听 IPv4 和 IPv6。

## 连接顺序

以下示例采用 [Railway 变量引用](https://docs.railway.com/variables/reference)。先为 Web 分配域名，确认已有顾问的实际监听端口。示例将顾问和 API 的 `PORT` 都显式设为 `8000`，Web 为 `3000`。若顾问已固定使用其他端口，请保留原值并确保域名的目标端口和变量引用一致。自定义域名请把对应的公网引用替换为实际 HTTPS 地址，不带路径或末尾斜杠。

### 1. 数据和密钥

- 备份现有顾问的 SQLite 数据库并核对持久卷和 `DB_PATH`。新部署用单副本、挂载 `/data`、`DB_PATH=/data/advisor.db`。已有数据需沿用原位置，切勿用空卷覆盖。App 账号、档案和已保存的文书版本单独存放在 PostgreSQL。为它启用备份。
- 创建名为 `WORKSPACE_BRIDGE_KEY` 的 Railway 共享变量，仅在 API 和顾问中引用。生成随机值可运行 `openssl rand -hex 32`。为不同密钥分别运行，勿复用、写入 Git 或传给浏览器。
- 保留顾问已有的 `APP_HASH_SECRET` 和 `PROFILE_SHARE_KEY`。若从未配置，前者至少 32 字符，后者必须为 64 位十六进制。替换已有密钥会影响用户识别或导致已授权的资料无法解密。
- API 需单独设置 `INVITE_CODE` 才能用共享邀请码注册。也可按 [账号说明](../app/server/README.md) 设置 `INVITE_SIGNING_KEY` 和 `ALLOW_SHARED_INVITE=false`，只允许限时专属邀请。两者都不设置会关闭注册，已有账号仍可登录。

### 2. API

在 API 服务的变量编辑器中填写以下内容。把 `Postgres` 换成实际的[数据库服务名](https://docs.railway.com/databases/postgresql)，使用私网连接串。确认域名变量已经解析。

```dotenv
PORT=8000
DATABASE_URL=${{Postgres.DATABASE_URL}}
COOKIE_SECURE=true
ALLOWED_ORIGINS=https://${{web.RAILWAY_PUBLIC_DOMAIN}}
ADVISOR_ORIGIN=http://${{advisor.RAILWAY_PRIVATE_DOMAIN}}:${{advisor.PORT}}
ADVISOR_PUBLIC_URL=https://${{advisor.RAILWAY_PUBLIC_DOMAIN}}
WORKSPACE_BRIDGE_KEY=${{shared.WORKSPACE_BRIDGE_KEY}}
```

[部署前命令](https://docs.railway.com/deployments/pre-deploy-command) 在 API 镜像中执行 `python railway_predeploy.py`。它先检查 PostgreSQL、Cookie、域名和联动密钥，再执行 Alembic 升级到 head。失败时查看 API 的部署日志，修正后重试。不要在 Web 或顾问服务重复执行迁移。需要模型辅助时仅在 API 服务端另设 `NEBIUS_API_KEY` 和 `NEBIUS_MODEL_ID`。

### 3. Web

```dotenv
PORT=3000
API_ORIGIN=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}
```

打开 Web 的 HTTPS 地址，确认 `/api/v1/health` 返回 200。用虚构账号验证注册、退出和重新登录，再查看项目列表。浏览器只请求 Web 同源的 `/api/v1/`，服务间的 `/api/v1/internal/` 路由由 Web 拒绝转发。无需在 Web 配置数据库地址、Linq 凭据或联动密钥。

### 4. 顾问和 iMessage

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
4. 若登录版出现问题，先在顾问服务移除 `WORKSPACE_URL` 并重新部署，首页将回到免登录入口。该动作仅切换入口。按需回滚 Web/API 到与当前数据库版本兼容的镜像。保留数据库、密钥及持久卷，不自动降级或清空用户数据。

## 本地复核镜像

在仓库根目录运行。数据库回归会创建并移除临时 PostgreSQL 17.6 容器，仅使用合成数据。

```sh
docker build -t shortlist-advisor .
docker build -f app/server/Dockerfile -t shortlist-api .
docker build -t shortlist-web app/web
docker run --rm --network none shortlist-api python -c 'import catalog; print(len(catalog.list_programs()))'
(cd app/server && .venv/bin/python -m pytest -q --postgres)
```
