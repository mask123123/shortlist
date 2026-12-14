# 将本机 Shortlist 接入 Codex

适配器使用 MCP 标准输入与输出，默认只连接本机 Docker 站点 `127.0.0.1:18379`。只有明确设置 `SHORTLIST_MCP_PORT=18377` 才会使用本机开发站点。两套站点的账号、数据和令牌互相独立。桌面客户端可在「工作台」菜单中连接 Docker 版。独立版使用自己的数据库和受保护端口，不能直接用于 MCP。

## 连接步骤

1. 在 `tools/shortlist-mcp/` 使用 Node.js 22 或更高版本运行 `npm ci`。用 `pwd` 确认该目录的绝对路径，用 `command -v node` 查看 Node 程序位置。
2. 登录[本机 Shortlist](http://127.0.0.1:18379/) 后，在「设置 → 连接 Codex → 新建授权」选择有效期和权限，点击「生成令牌」。默认只读、24 小时到期，可改为 1 小时或 7 天。每个账号最多 10 个有效连接。
3. 按 [Codex 官方 MCP 配置指南](https://developers.openai.com/codex/mcp/) 在个人配置文件中添加以下内容。将两个路径替换为实际绝对路径。配置文件仅引用变量名。不要把令牌本身粘贴到配置、代码、聊天或截图中。

```toml
[mcp_servers.shortlist]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/shortlist-studio/tools/shortlist-mcp/server.mjs"]
env_vars = ["SHORTLIST_MCP_TOKEN", "SHORTLIST_MCP_PORT"]
```

4. 在本机终端用隐藏输入读取一次性显示的令牌，再从同一终端启动 Codex CLI。以下示例适用于 macOS 默认的 zsh。可在启动前运行 `export SHORTLIST_MCP_PORT=18377` 选择另一个已授权的开发站点。默认站点可用 `unset SHORTLIST_MCP_PORT` 恢复。

```sh
read -rs 'SHORTLIST_MCP_TOKEN?请粘贴连接令牌并按回车 '
echo
export SHORTLIST_MCP_TOKEN
codex
unset SHORTLIST_MCP_TOKEN
```

5. 在 Codex 中先尝试「用 Shortlist 查询我的收藏数和待办数量」。独立启动的图形客户端可能不会继承终端变量，需确保实际启动 MCP 的进程获得对应变量。

## 权限边界

| 工具 | 默认可用 | 可见信息或操作 |
| --- | --- | --- |
| `summary` | 是 | 收藏数、未完成待办数 |
| `search_programs` | 是 | 在目录内搜索英文院校、专业或项目标识，最多返回 12 条摘要 |
| `list_favorites` | 是 | 当前授权账号收藏的项目摘要 |
| `add_favorite` | 需另行授权 | 按目录标识收藏一个项目，重复请求不会生成重复收藏 |
| `create_task` | 需另行授权 | 新增标题和可选日期，重复请求可能新增重复待办 |

- 每次启动只查询授权范围，调用工具时才读取所需信息。适配器只访问固定本机接口，不读浏览器存储、Cookie 或档案文件。没有任意网址、院校访问、支付、提交、发送消息或删除工具。Codex 使用的模型可能会接收工具返回值，生成令牌前请确认权限范围。
- 令牌只显示一次，服务端保存 SHA-256 摘要。撤销或到期后，后续调用被拒绝。需要调整权限时，撤销原连接，重新生成令牌并重启连接。退出浏览器登录不会自动撤销授权。
- 在「设置 → 连接 Codex → 刷新连接」查看最近 20 条记录。记录含授权编号、动作、结果和时间。查询参数、任务标题和令牌不会进入审计表。无法识别令牌或不符合请求格式的调用不会附加到用户记录。
- 接口无自动重试。若写入时断线，请先在工作台核实待办或收藏是否已创建。

## 可重复验证

在已安装依赖的仓库中运行，使用临时 SQLite 和合成账号。测试会启动独立环回端口，不需要现有学生账号、Codex 配置或线上学校服务。

```sh
cd server
.venv/bin/python -m pytest -q tests/test_integrations.py
cd ../tools/shortlist-mcp
npm ci
npm test
npm run test:ui
```

最后一项需要本机 Chrome 和已执行过 `npm run build` 的 web 目录。它会启动生产构建的独立副本，在浏览器注册合成账号、授权单项写入，经实际 Next 反代运行 MCP 工具，再核验审计和撤销行为。
