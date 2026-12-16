# Shortlist for Mac

## 本机联调版

这是使用 Electron 的 macOS 客户端。它与浏览器连接同一套本机工作台和顾问服务。请先按[仓库说明](../../README.md)准备两个 Python 虚拟环境和 Web 构建产物。使用 Node.js 24 在仓库根目录执行以下命令。

```sh
cd app/desktop
npm ci
npm run package:connected
open "dist/connected/Shortlist-darwin-$(node -p process.arch)/Shortlist.app"
```

- 将生成的 Shortlist.app 复制到个人「应用程序」目录即可使用。此包采用本机签名，记录构建时的仓库和 Node 路径，只供这台 Mac 使用。移动仓库或更换 Node 路径后请重新打包。不要分发此包。
- 打开时先检查 [Web 工作台](http://127.0.0.1:18377/)。服务未运行时，客户端会尝试启动仓库的 `scripts/shortlist_local.py`。应用退出后，服务继续供浏览器使用。Web 源码变更后需重新构建并重启本机服务。
- 用与 Web 相同的账号登录。登录会话、语言和本机材料原件按客户端保存。服务器保存的档案、申请、文书版本和任务共用，切换客户端后可用 ⌘R 刷新。先保存编辑中的内容。
- 在「设置 → iMessage 顾问」管理共享。仅在本机模式下可用 START 和 STATUS 按钮模拟顾问查询。真实收发需单独配置 Linq 和服务端配对。顾问不会自动取得文书或附件。

## 线上联调版

在 `app/desktop` 安装依赖后，用受信任的工作台和公开顾问地址替换下方示例，重新打包。两个地址都必须是 HTTPS 根地址。此版本直接打开线上工作台，不启动本机服务，也不迁移本机账号或文件。

```sh
SHORTLIST_WEB_ORIGIN=https://workspace.example.org \
SHORTLIST_ADVISOR_ORIGIN=https://advisor.example.org \
npm run package:connected
```

在「设置 → iMessage 顾问」确认打开「信息」，核对收件人后亲自发送 `LINK`。十分钟内回到工作台输入配对码，再选择允许共享的资料和进度。

## 申请流程

在「选校」把项目加入申请，保存关联的 PS 或 SOP 后，进入「网申浏览器 → 演示预填 → 核对表单」。演示只在工作台内运行，核对页会列出缺项。

项目同时收录在安装包的受支持清单时，可以进入只读官网或辅助网申。辅助网申会打开真实院校网站，请先确认学校允许的操作。登录、上传材料、核对声明和决定是否递交都由本人负责。支付已停用。网申进度以学校回执为准，需要在工作台更新。

## 其他运行方式与测试

- 已有工作台时，可用 `SHORTLIST_URL=http://127.0.0.1:18377/ npm start` 调试，也可指定受信任的 HTTPS 工作台。此模式不会启动服务。
- 独立版沿用 `npm run setup:api`、`npm run package:mac`、`npm run test:package`，使用独立数据目录。独立版菜单也可切换至单独的 Docker 测试实例。该实例可在 `app/` 运行 `scripts/beta.sh up` 启动，使用独立账号及数据库。跨端测试请使用上面的本机联调版。
- `npm test` 检查本机配置、网址、字段和请求策略。`npm run test:desktop` 使用模拟学校页面检查窗口隔离、菜单、确认和取消等流程。
