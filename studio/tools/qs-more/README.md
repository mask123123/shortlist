# 伦敦国王学院、马来亚大学与索邦大学

首次运行先用 `uv run --with playwright playwright install chromium` 安装 Chromium。随后在仓库根目录运行 `uv run tools/qs-more/refresh.py`，用新浏览器上下文通过公开 Next 按钮逐页查询 KCL 目录。默认使用临时缓存。复查本轮结果时可使用 `--cache /path/to/private-temporary-directory`，目录需预先创建。通过覆盖检查后原子更新 `.runtime/qs-more/programs.json`。

- KCL 授课型目录 16 页共 238 条，筛选保留 210 条可授硕士学位的课程。Digital Futures 的学位由官网详情核实，排除单独的证书、文凭、本科和临床博士。
- 马来亚大学公开院系目录和 2026 研究生手册第 2 页理学院栏目共 137 条。院系目录中有独立项目 URL 的优先使用直达链接。
- 索邦大学文学院和科学与工程学院共 136 条，包含双硕士、M1/M2 及具体专业方向。未覆盖健康学院。
- 统计单位是同校同名去重后的目录条目，与独立授予学位数不同，课程是否接受申请仍需查看当期招生信息。
