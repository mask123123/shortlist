# 授权录取线索同步

此工具面向部署方。仅在服务方取得面向全部登录用户展示数据的授权后，接入该提供方的 HTTPS JSON 导出服务。工具不访问小红书，不读取 Cookie 或个人账号。默认关闭，客户端无法配置目标地址或传入参数。

## 部署

在 Linux 或 macOS 使用 Python 3.12 和本仓库的服务端目录。让工具和 API 使用相同的非特权系统账号。选择代码库和公共 Web 目录以外的专用私有目录。下面的提供方域名是示例，需换成部署方已核验的真实授权地址。

```sh
mkdir -p "$HOME/.shortlist/feeds"
chmod 700 "$HOME/.shortlist/feeds"
export SHORTLIST_XHS_FEED_FILE="$HOME/.shortlist/feeds/xhs-feed.json"
export SHORTLIST_XHS_FEED_URL="https://provider.example/admissions/notes.json"
python3 tools/xhs-feed/pull.py
```

- 只把 `SHORTLIST_XHS_FEED_FILE` 同时提供给 API 进程。它必须是绝对路径，文件名固定为 `xhs-feed.json`。父目录须归运行账号所有、无软链接，组和其他用户不可写。首次运行请勿预建空文件。
- 仅同步进程需要 `SHORTLIST_XHS_FEED_URL`。地址必须使用小写公网域名、HTTPS 默认端口和普通路径，不含查询参数、用户信息或片段。只支持直接返回文件的服务，禁用重定向和代理。校验 DNS 返回的所有地址，以选中的公网地址建立连接，用原域名校验证书。拒绝已知小红书域名、IP 字面量和本地地址。
- 可选 `SHORTLIST_XHS_FEED_TOKEN` 由部署环境的密钥管理工具注入，只作为 Bearer 凭证发送到配置的服务。不要写进 URL、仓库、命令行或日志。
- 默认拉取一次。可将 `SHORTLIST_XHS_POLL_SECONDS` 设为 300 到 86400 的整数持续轮询。每次操作总时限为 45 秒。更新成功返回 0，单次刷新失败返回 1，启动配置错误返回 2。轮询中出错保留旧文件，下个周期再试。

## 数据契约

HTTP 200，`application/json`，UTF-8，无压缩，最大 256 KB。每次为完整快照，1 至 50 条，仅接受以下字段。示例项目和笔记链接仅用于说明。

```json
{
  "notes": [
    {
      "slug": "hkust-msba",
      "intake": 2027,
      "month": "2024-03",
      "kind": "offer",
      "url": "https://www.xiaohongshu.com/explore/Sample"
    }
  ]
}
```

项目必须存在于部署版本的目录中。入学年为 2024 至 2050 的整数。事件月份从 2024 年 1 月到东八区当月。进度可取 `submitted`、`interview`、`waitlist`、`offer`、`rejected`。只允许无追踪参数的标准公开笔记长链接。禁止正文、作者信息和分享短链。同一项目、入学年、进度和链接的重复记录合并，月份冲突会拒绝整批。

校验通过后在同一目录创建权限为 0600 的临时文件，写盘成功后原子替换。拒绝覆盖软链接、硬链接和非线索文件。空响应、无效数据或失败不会清空旧数据。学生在「录取动态 → 导入小红书」核对后才能私存，不自动参与社区统计。

运行 `python3 -B tools/xhs-feed/test_pull.py` 可用模拟响应完成离线测试，不会访问提供方。
