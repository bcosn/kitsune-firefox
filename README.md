# Bcosn Tab Control for Firefox

**0.10.2 · Windows x64 · Firefox 142+ · 未签名审核候选版**

用本地 Codex 控制 Firefox 后台标签页。工具栏弹窗可以查看站点请求、批准接管已有标签页、暂停操作或撤销授权。这个社区分支基于 [Kitsune](https://github.com/junyeong-nero/kitsune)，与 OpenAI、Mozilla 无隶属关系。

[Windows 安装指南](firefox/WINDOWS.md) · [隐私说明、权限用途及审核步骤](firefox/REVIEW.md) · [上游文档](README.upstream.md) · [MIT 许可](LICENSE)

## 从源码试用

GitHub 历史发行版 0.9.2 使用旧版 Python 通信方式。请使用同一份 0.10.2 源码构建扩展和 Rust 主机。先关闭使用旧主机的 Firefox 与 Codex，再在项目根目录执行以下命令。需要 Python 3.12、Rust MSVC、Visual Studio C++ 构建工具及 Windows SDK。

```powershell
py -3.12 scripts/build_firefox.py
cargo test --locked --manifest-path firefox/native/Cargo.toml
cargo build --release --locked --manifest-path firefox/native/Cargo.toml
.\firefox\native\install-host.ps1 -Binary .\firefox\native\target\release\firefox-codex.exe
.\firefox\native\install-codex.ps1
```

在 Firefox 打开 `about:debugging#/runtime/this-firefox`，临时载入 `dist/codex-firefox-control-0.10.2.zip`。重启 Firefox 后需重新临时载入。一次仅连接一个 Firefox 配置。重新打开 Codex 后调用 `firefox_status`，核对 `connected` 与 `versionsMatch` 均为 true。未收到扩展上报时，`extensionVersion` 与 `versionsMatch` 为 null。

## 操作与隐私

- 网站授权按协议、主机和端口区分。请求等待 45 秒。接管已有标签页需单独批准。
- 18 个 MCP 工具通过 Firefox Native Messaging 和本机命名管道通信。列出标签可能在授权前返回标题和网址路径。页面内容与截图可能经客户端传给模型服务。请避免在敏感页面操作。
- 弹窗显示扩展与主机之间的连接状态。升级时若出现 `failed to fill whole buffer`，请先确认旧客户端已退出并核对两端版本。

## 自动化测试

完整仓库的 Python 测试环境需安装项目测试依赖。先关闭已连接的扩展，保持 Windows 主机注册，运行以下命令。交互测试仅在隔离配置的本机演示页上模拟授权，不读写日常配置。

```powershell
python -m unittest discover -s tests -p test_build_extension.py
$env:KITSUNE_E2E_BROWSER = "$env:ProgramFiles\Mozilla Firefox\firefox.exe"
python firefox/tests/firefox_smoke.py
```
