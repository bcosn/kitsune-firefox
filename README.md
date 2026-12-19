# Kitsune · Firefox control for Codex

在本地 Codex 里发起任务，让 Firefox 使用当前浏览器配置中的登录状态，在后台标签组中处理网页。点击工具栏图标即可查看连接状态、处理授权。齿轮里可以暂停、收回网站授权或查看受控的标签页。

[下载 Firefox 扩展](https://github.com/bcosn/kitsune-firefox/releases/latest/download/codex-firefox-control-0.9.2.zip) · [版本说明](https://github.com/bcosn/kitsune-firefox/releases/latest) · [上游文档](README.upstream.md) · [MIT 许可证](LICENSE)

![Firefox 工具栏弹窗的浅色和深色预览](firefox/preview.png)

> 独立社区分支，与 OpenAI、Mozilla 无隶属关系。界面参考早期 Codex for Chrome 的[浅色](https://doc.jarvisuni.com/openai/_official_assets/images/codex/app/chrome-connected-light.png)与[深色](https://doc.jarvisuni.com/openai/_official_assets/images/codex/app/chrome-connected-dark.png)截图。图中用模拟连接状态展示两套主题。实际状态来自本机 Kitsune 桥接服务。

## 使用

在能访问这台电脑的 Codex 会话中直接说：

> 使用 firefox MCP，在后台打开 example.org 并总结标题，保持我当前的标签页不变。

- **连接**　弹窗中的绿色状态表示浏览器已连接本机桥接服务。空闲时服务可能尚未启动。在 Codex 中发起一次 Firefox 工具调用即可按需启动。连接状态不代表模型正在操作页面。
- **站点授权**　工具栏出现数字时，点击扩展查看请求。可拒绝、允许一次或记住该站点。长期授权按协议、主机和端口精确匹配，点击齿轮可以移除。请求等待约 7.5 秒，超过后工具可能先返回。此时仍可在 90 秒内处理，随后在 Codex 重试。
- **标签页**　Codex 可读取已打开网站，用户原有标签默认禁止写入。需要更改时可在弹窗批准或拒绝交接，随后可以收回。新开标签使用独立的 Codex 标签组。标签分组取决于 Firefox 支持情况。
- **暂停**　打开齿轮，开启「暂停浏览器控制」。新操作被拒绝，已在执行的操作可能完成。这里也能查看工具调用、切换至受控页面、设置闲置清理时间。网站与工具权限可以单独管理。
- **范围**　使用本机 MCP。没有侧边聊天、模型服务商、API 密钥或额外的原生消息助手。无需另开 Chromium。桌面客户端的原生浏览器选择菜单由 OpenAI 管理，本分支不会添加原生 `@Firefox` 入口。

## 安装

适用于 Windows、Firefox 142+、Python 3.12 和支持本地 MCP 的 Codex 客户端。主浏览器需保持运行，后台标签与无头浏览器的行为不同。

1. 从 [Releases](https://github.com/bcosn/kitsune-firefox/releases/latest) 下载扩展 ZIP 和源码。解压源码，在源码根目录打开 PowerShell。已配置此版本的电脑直接从第 3 步开始。
2. 在要长期保留的位置安装固定版本的本地服务。安装脚本仅向当前用户的 Codex 配置追加 `mcp_servers.firefox`，遇到已有的不同配置会停止。无需管理员权限。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --index-url https://pypi.org/simple --only-binary=:all: kitsune-browser-mcp==0.9.2
.\.venv\Scripts\python.exe .\firefox\install_windows.py
```

3. 在 Firefox 地址栏打开 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件」，选 **codex-firefox-control-0.9.2.zip**。如果选择器过滤了 ZIP，可解压后选其中的 `manifest.json`。不要使用 GitHub 自动生成的源码包作为扩展，也不要同时启用原版 Kitsune。
4. 在扩展菜单中将 Kitsune 固定到工具栏。重启本地 Codex 客户端并开启新会话，使用 `/mcp` 或 `codex mcp get firefox` 查看配置，再发起浏览器任务。

**预览版未取得 Mozilla 签名。** 每次 Firefox 重启后都需重新临时加载。要持久安装，需用此分支的扩展 ID 完成 [Mozilla 签名](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/)。上游签名不能沿用。请保留浏览器的签名检查。

移除时，在 Firefox 中移除扩展，然后执行 `codex mcp remove firefox` 并重启客户端。请先确认该名称仍指向本次安装的服务。

## 权限与限制

- 扩展需要访问网页、标签、浏览器会话以及网络请求，才能操作页面、分组并限制导航。构建时已去除上游的直接 Cookie、剪贴板、清除浏览数据、下载、历史和书签等权限。登录状态通过原有网页会话复用，无需导出 Cookie。不同容器或隐私窗口的登录可能不共享。
- 只向本地 Codex 启用 16 个浏览器工具。禁用 Python 脚本和任意页面代码工具，开启 Kitsune 的敏感动作确认。配置不是安全沙盒。页面中可能有恶意指令，避免在含有敏感数据的配置中运行。
- 站点确认覆盖直接打开网址、读页和常见页面交互。列出标签时仍可能返回网址和标题。跳转、嵌入内容和操作附带的自动快照不能视为逐域隔离。页面信息可能通过 Codex 发给模型，受客户端自己的数据政策约束。详见[上游安全说明](https://junyeong-nero.github.io/kitsune/docs/security/)。
- 网页需要真实用户输入、登录验证或系统弹窗时，请自己接手操作。此扩展的连接、网页授权与[官方浏览器扩展](https://learn.chatgpt.com/docs/chrome-extension)各自独立。

## 构建和验证

在完整源码根目录用上述 Python 环境运行：

```powershell
.\.venv\Scripts\python.exe scripts/build_firefox.py
.\.venv\Scripts\python.exe firefox/tests/test_install.py
.\.venv\Scripts\python.exe -m unittest discover -s tests -p test_build_extension.py
$env:KITSUNE_E2E_BROWSER = "$env:ProgramFiles\Mozilla Firefox\firefox.exe"
.\.venv\Scripts\python.exe firefox/tests/firefox_smoke.py
```

产物为 `dist/codex-firefox-control-0.9.2.zip`。构建脚本使用上游去除开发代码的打包模式，替换更新指向和扩展 ID，并加入本分支弹窗和授权逻辑。测试使用独立临时 Firefox、随机本机端口和模拟网页，不使用个人账号。

基于 [junyeong-nero/kitsune](https://github.com/junyeong-nero/kitsune) 开发，保留原项目的 MIT 许可与作者署名。
