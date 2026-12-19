# Bcosn Tab Control for Firefox

用本机 Codex 在常用 Firefox 配置里操作网页。**0.11.0 审核候选版**支持 Windows x64 和 Firefox 142 及以上。保留 [Kitsune](https://github.com/junyeong-nero/kitsune) 的 MIT 许可与署名。独立社区扩展，与 OpenAI、Mozilla 无隶属关系。

[Windows 安装指南](firefox/WINDOWS.md) · [权限、隐私和复现说明](firefox/REVIEW.md) · [上游文档](README.upstream.md) · [MIT 许可证](LICENSE)

![英文、中文与明暗主题下的紧凑弹窗](firefox/preview.png)

## 在 Firefox 中使用

打开安装了扩展的 Firefox 配置。看到工具栏显示「已连接」后，可以在本机 Codex 中说“用 Firefox 打开维基百科，切到前台给我看”。本项目通过 MCP 连接，不提供官方桌面端内置的浏览器提及或侧聊。

- **访问网站**　首次使用网站时，可拒绝、允许本次会话或始终允许。会话按 MCP 进程划分。暂停、客户端正常退出或断开连接会清除临时授权。
- **管理标签页**　默认在后台打开，按会话分组。要操作你原有的页面，需单独批准接管。可立即收回控制。已有页面和固定页不能通过客户端关闭。
- **管理权限**　在齿轮中调整主题、暂停、查看受控页面或管理网站和工具。禁止域名包含子域名，始终优先。历史查询为可选功能，逐次请求，限定最近 24 小时，最多返回 10 条结果。

![网站授权、齿轮设置、接管请求](firefox/controls.png)

图中为实际 Firefox 渲染的界面预览，连接状态和网站数据为示例。紧凑布局参考 [Codex for Chrome 早期文档存档](https://doc.jarvisuni.com/openai/codex/app/chrome-extension.html)。设置页及授权交互由本项目在 Firefox 内实现。

## 从源码安装

Windows 需要 Python 3.12、Rust MSVC、Visual Studio C++ 构建工具及 Windows SDK。请使用同一版本的扩展和主机。下列命令在仓库根目录运行。

```powershell
py -3.12 scripts/build_firefox.py
cargo test --locked --manifest-path firefox/native/Cargo.toml
cargo build --release --locked --manifest-path firefox/native/Cargo.toml
.\firefox\native\install-host.ps1 -Binary .\firefox\native\target\release\firefox-codex.exe
.\firefox\native\install-codex.ps1
```

在日常 Firefox 打开 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件」，选择 `dist/codex-firefox-control-0.11.0.zip`。重新启动 Codex 后调用 `firefox_status`，核对 `connected` 和 `versionsMatch`。未签名扩展在浏览器重启后需要重新加载。不要关闭签名检查或使用 GitHub 自动生成的源码 ZIP 载入扩展。旧版 0.9.2 的 Python 主机和 0.10.x 的测试启动器与此版本使用不同的通信方式。

## 复现与自动化

单独构建扩展仅依赖 Python 标准库。运行 `py -3.12 scripts/package_firefox.py` 会生成未签名 ZIP、审核源码并在新的目录中验证重建结果。添加 `--exe firefox/native/target/release/firefox-codex.exe` 可在 Windows 构建机上生成带本机程序和依赖许可的完整包。

完整测试还需要 Node.js 及项目的 Python 测试依赖。真实浏览器测试仅使用隔离的临时配置和本机测试网页。每个测试使用独立命名管道，先核对 Firefox 主进程号，无法核实时停止。测试连接与日常连接分开。

日常使用时，先检查 `firefox_status`。字段 `channel` 应为 `desktop`，`firefoxPid` 应与目标 Firefox 的主进程号一致。可在目标窗口打开 `about:processes` 查看主进程。通道本身不能证明使用了哪个个人配置。查询状态后，若连接换到其他 Firefox 进程，主机会拒绝后续网页操作，需重新核对状态。

```powershell
node --test firefox/tests/access.test.cjs
python -m unittest discover -s tests -p test_build_extension.py
$env:KITSUNE_E2E_BROWSER = "$env:ProgramFiles\Mozilla Firefox\firefox.exe"
python firefox/tests/firefox_smoke.py
```

## 数据边界

列出标签可能在授权前返回标题和网址路径。网页文字、表单状态、截图、经批准的历史搜索结果和操作结果可经 MCP 客户端发往模型服务。扩展无直接 Cookie 权限，不提供密码库读取或任意脚本执行工具。请避免在敏感页面运行，尤其不要把登录凭据交给聊天。浏览器的活动登录状态仍可授权网站操作，注意核对当前账号。
