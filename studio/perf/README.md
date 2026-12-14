# 本机容量测试

从仓库根目录运行。测试使用合成账号、临时 PostgreSQL 17.6 Alpine 容器和本地进程。先准备 Python 3.12 的 `server/.venv`、Node.js 24、Docker 和 Git，确保 PostgreSQL 镜像已经缓存。

```sh
docker pull postgres:17.6-alpine
server/.venv/bin/python perf/burst.py --output api_local
server/.venv/bin/python perf/burst.py --via-web --output web_local
```

第二条测试通过 Next.js 的同源转发访问 API。Web 从当前 Git 提交构建，后端读取工作目录。输出名必须尚未使用。结果在 `perf/` 下生成，默认不加入版本控制。

每轮检查响应内容和会话归属，最后回读写入。1,000 个预建会话的同步请求只检验一次突发负载。持续在线人数、登录峰值、邮件及模型等外部服务应在独立部署环境另行验证。
