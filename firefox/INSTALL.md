# Firefox Control 0.12.0 安装指南

Bcosn Tab Control 是独立社区项目，支持 Windows x64、Firefox 桌面版 142 及以上，以及支持本机 MCP 的 Codex 客户端。它使用本机程序连接 Firefox 和 Codex。Mozilla 提供扩展签名，项目通过 [GitHub Releases](https://github.com/bcosn/kitsune-firefox/releases) 自行分发。

## 安装

1. 先打开过一次本机 Codex。保存工作后退出 Codex，打开平时使用的 Firefox。如果装有同 ID 的临时测试副本，先从 `about:debugging#/runtime/this-firefox` 移除该临时副本。也可在保存标签页后重启 Firefox 来清除临时扩展。
2. 从同一个 0.12.0 Release 下载 **`Firefox-Control-0.12.0-Setup-x64.exe`**，核对来源和 SHA-256 后运行。安装包已内置配套程序和签名 XPI，无须另装 Python、Node.js 或 Rust。无需管理员权限。
3. 选择「安装并打开 Firefox」。默认只配置本项目的 `[mcp_servers.firefox]`。已有自定义配置时，安装器会保留原文件并停止。可取消勾选自动配置，再按本文的手动配置步骤处理。
4. 确认 Firefox 使用的是预期配置，阅读扩展权限和数据使用说明，决定是否点击「添加」。看到扩展后可将它固定到工具栏。签名版通过正常安装流程添加后，重启 Firefox 仍会保留。
5. 重新打开 Codex，在新会话中运行 `firefox_status`。扩展的齿轮页显示 Firefox 主进程号和窗口号，应与目标窗口一致。正常情况下 `connected` 和 `versionsMatch` 均为 `true`，`paused` 为 `false`，安装方式显示「已安装」。可先用维基百科验证。

### 已经有 0.12.0 本机程序

已配置同版本本机程序的用户只需下载 `Firefox-Control-0.12.0.xpi`。如果浏览器没有弹窗，在日常 Firefox 中按 **Ctrl+Shift+A**，点击齿轮 →「从文件安装附加组件」，选择下载好的 XPI。也可点击安装器的「打开目录」找到该文件。若有多个 Firefox 安装，请先确认当前配置。保留 Firefox 签名检查。

### 校验下载

在下载目录打开 PowerShell，对照该版本 `SHA256SUMS.txt` 的对应行。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\Firefox-Control-0.12.0-Setup-x64.exe
Get-FileHash -Algorithm SHA256 -LiteralPath .\Firefox-Control-0.12.0.xpi
```

只需校验实际下载的文件。Mozilla 的签名覆盖 XPI。安装器和本机 EXE 未使用 Windows Authenticode 证书，系统可能显示「未知发布者」。校验值用于确认文件一致性，不能替代发布者身份验证。来源不明、哈希不符或系统拦截时请停止安装，保留安全设置。

## 安装器会改动什么

- 使用当前用户的「文档」目录，在 `Codex\FirefoxControl\desktop\0.12.0` 下写入本机程序、主机清单、签名 XPI 和许可文件。
- 在 `HKEY_CURRENT_USER\Software\Mozilla\NativeMessagingHosts\io.github.bcosn.firefox_control_v3` 登记主机清单，仅允许 `kitsune-firefox@bcosn.github.io` 连接。安装器不直接修改 Firefox 配置文件。
- 勾选自动配置后，更新 `CODEX_HOME` 下的 `config.toml`。未指定该环境变量时使用当前用户的 `.codex` 目录。识别到本项目生成的 0.10 或 0.11 旧配置时，仅将原来的 Firefox 配置段备份到安装目录的 `previous-firefox-mcp.toml`。安装器会拒绝覆盖冲突文件和自定义配置。
- 若选择手动管理，在自己的配置文件内添加下面的配置，已有同名配置段时请编辑原段。将示例路径替换为实际文档目录中的程序路径。

```toml
[mcp_servers.firefox]
command = 'C:\Users\YOUR_NAME\Documents\Codex\FirefoxControl\desktop\0.12.0\firefox-codex.exe'
args = ["--mcp"]
tool_timeout_sec = 135
```

## 日常使用和数据

访问新网站、接管已有标签页、使用历史记录等请求分别确认。Firefox 在后台时，Windows 通知仅显示待确认数量及操作提示，点击横幅仍需在扩展内确认。点齿轮 →「网站与工具权限」→「浏览器控制」可以测试或关闭通知。可通过齿轮暂停控制或交还标签页。

扩展可在已登录网页中工作。网页内容、标签信息、截图、填写结果和主动分享的文字可能经本机 MCP 客户端传至模型服务。未授予网站权限时，列举网页标签仍会返回来源、编号和状态。请避开密码、付款和其他敏感页面。同一 Windows 用户下能够运行配套程序的软件也可能向扩展发起请求。详见[数据使用说明](https://github.com/bcosn/kitsune-firefox/blob/firefox-control-0.12.0/firefox/REVIEW.md)。

## 升级与移除

本版通过 GitHub 手动更新。升级时请使用同一个 Release 的扩展与本机程序。两者版本不一致会拒绝网页操作。不要将 GitHub 自动生成的源码 ZIP 当作扩展安装。

卸载时先在 Firefox 附加组件管理器中移除 Bcosn Tab Control，再退出 Codex。只在核对路径属于本项目后移除对应的 `[mcp_servers.firefox]` 配置段和上述当前用户注册项。如需回退，可把已备份的旧配置段放回原处，同时恢复匹配的主机和扩展。确认程序已退出、无需保留备份后，再移除本版本安装的文件。保留其他版本和无关的 Codex 配置。
