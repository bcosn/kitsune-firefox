# Bcosn Tab Control 使用说明

这份 Windows x64 体验包包含 Rust 主机 0.10.2 和 Firefox 扩展 0.10.2。适用于 Firefox 桌面版 142 及以上。用户无需安装 Python、Rust 或 Node.js。当前只支持一个处于连接状态的 Firefox 配置。

## 更新

先退出使用旧主机的 Codex 和 Firefox，再同时更新主机和扩展。主机和扩展从同一份 Cargo.toml 读取发行版本。旧扩展未上报版本时，extensionVersion 和 versionsMatch 为 null。旧的 MCP 进程需重新启动才能使用新版客户端。

清单构建需要 Python 3.11 或更高版本。此包不包含本机专用的 web-ext 测试启动器。

## 在新电脑安装

1. 首次运行本地 Codex 生成配置文件，关闭 Codex。将整个安装包解压。检查程序来源及校验值。EXE 尚未进行 Windows 代码签名。
2. 在解压目录内的 PowerShell 里执行下面两条命令。第一条安装本机程序并登记 Firefox 主机，第二条为本地 Codex 添加 firefox MCP 服务。如果已存在不兼容的自定义配置，脚本会停止。
3. 打开日常使用的 Firefox，进入 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件」，选择解压目录内的 **Firefox-Control-0.10.2.zip**。请勿把整个 Windows 安装包当作扩展。当前未取得 Mozilla 签名，重启浏览器后需要重新临时加载。
4. 将扩展固定在工具栏。打开本地 Codex 新会话，使用 Firefox MCP。扩展弹窗的“已连接”只表示已连接本机程序。

```powershell
.\install-host.ps1
.\install-codex.ps1
```

## 试用

可以在 Codex 里说“用 Firefox MCP 在后台打开 https://example.org/ ，读取页面标题，不要切换我的当前标签页”。看到扩展角标时点开工具栏图标，选择允许一次、允许此网站或拒绝。允许一次仅对本次操作有效。后续读取可能再次询问。要写入原有标签，需另外批准接管。

扩展设置在齿轮里。可暂停控制、移除站点授权、限制网站、查看并关闭助手新开的标签页。已开始的操作可能完成。0.10.2 可选浅色、深色或跟随系统。

## 数据和安全

标签页列表可能在逐站授权前暴露标题和网址路径。网页文本、表单内容、截图和交互结果可经本机程序传给 Codex，继而发送给模型服务。请避免在密码、支付和其他敏感页面上使用。没有侧聊、第三方模型供应商选择器或通用代码执行工具。本地运行程序的其他客户端也可发起请求。原有站点登录状态通过当前 Firefox 配置使用，无需导出 Cookie。

## 核对与移除

在 PowerShell 中运行以下命令可检查本机连接。查看 hostVersion、extensionVersion 和 versionsMatch，断开时后两者为 null。

```powershell
$dir=Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Codex\FirefoxControl'
& (Join-Path $dir 'firefox-codex.exe') --status
```

如果显示未连接，确认扩展在当前配置中已加载、程序已登记且没有其他 Firefox 配置占用连接。等待约 15 秒让它重试。使用临时扩展时，重启 Firefox 需要重新临时加载。

卸载时先在 Firefox 中移除扩展，关闭本地 Codex，移除配置中的 `[mcp_servers.firefox]` 段。若此前有旧版安装，安装目录中的 previous-firefox-mcp.toml 可能保存了上一份 Firefox 配置。核对后再清理当前用户注册项 `Software\Mozilla\NativeMessagingHosts\io.github.bcosn.firefox_control` 以及上述安装目录。不要删除 Firefox 的个人配置文件。

这是基于 Kitsune 的独立社区分支。旧版 GitHub 0.9.2 使用 Python 桥接，不能与此包混用。
