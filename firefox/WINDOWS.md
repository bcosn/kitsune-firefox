# Bcosn Tab Control for Firefox 0.11.0

适用于 Windows x64、Firefox 桌面版 142 及以上，以及支持本机 MCP 的 Codex 客户端。独立社区扩展，基于 Kitsune 开发。此版本不含侧聊，不要求安装 Python、Rust 或 Node.js。

## 第一次安装

1. 先打开一次 Codex 以生成本机配置，再关闭 Codex。核对 Windows 包的 SHA-256，完整解压到本机。此候选版尚未取得 Mozilla 签名，EXE 也未做 Windows 代码签名。
2. 在解压后的文件夹打开 PowerShell，运行 `.\setup.ps1`。脚本校验包内文件、安装当前用户的本机程序，注册 Firefox 主机，然后更新 Codex 的 Firefox MCP 段。遇到无法识别的自定义配置会停止。无需管理员权限。
3. 打开你平时使用的 Firefox 窗口，确认是希望使用的个人配置。在地址栏进入 `about:debugging#/runtime/this-firefox`，点击「临时载入附加组件」，选择脚本输出的 `Firefox-Control-0.11.0.zip`。不要选择完整 Windows 包、GitHub 源码包或审核源码包。
4. 将 Bcosn Tab Control 固定到工具栏，点图标查看连接状态。已连接表示当前配置的扩展和 Windows 主机完成握手。首次安装或升级后，请重新打开 Codex，开始新会话。
5. 试说“用 Firefox 打开维基百科，让我看到这个页面”。核对授权提示中的网址，选择「本次会话」即可继续。若 Firefox 未在前台，点工具栏数字角标处理请求。

Firefox 正式版重启会移除临时扩展。再次使用时只需重复第 3 步。此包不关闭签名检查、不导入个人配置、不启用调试服务，不会自动创建另一个测试浏览器。正式持久安装需要 Mozilla 签名版 XPI。

## 日常操作

- **当前配置**　复用正在连接的 Firefox 配置内的网站登录状态。一次只支持一个已连接的配置。不同容器或隐私窗口可能使用不同的登录状态。不要用旧的 Firefox-Test.cmd 验收日常配置。
- **网站授权**　拒绝会结束本次请求。「本次会话」仅限当前 MCP 进程，断开或暂停后清除。它不等同于桌面客户端内部的聊天 ID。「始终允许」在本机按协议、主机和端口保存。禁止列表覆盖子域名并优先于所有允许规则。开启「始终允许访问所有网站」会跳过未屏蔽网站的访问提示，请谨慎使用。
- **标签页**　默认后台打开，同一会话的新标签在支持的 Firefox 窗口内分组。需要展示时可要求前台打开。已有标签页默认只读，接管需单独确认。点击「收回控制」可以立即归还。齿轮中「保留」会解除受控状态，避免闲置清理将它关闭。手动批量清理保留接管页与固定页。
- **工具权限**　点击齿轮 → 网站与工具权限。可管理允许和禁止规则、调整操作确认、切换浅色或深色、关闭自动弹出。网站和接管请求最多等待 45 秒，普通操作确认等待 35 秒。超时后不会重放操作。暂停会取消等待中的请求，并收回临时权限。已经开始的操作可能完成。
- **历史查询**　仅在你明确要求时使用。每次须进入设置核对关键词并单独批准，Firefox 可能另行提示授予可选的历史权限。只返回最近 24 小时的最多 10 个匹配结果，过滤禁止域名、参数和片段。查询结束时扩展会请求释放历史权限。没有永久授权历史搜索的入口。

## 隐私与连接

列出标签时可在网站授权前看到标题和网址路径。网页文字、表单状态、操作结果、历史结果和截图可能经客户端提交给模型服务。扩展没有 cookies 权限，也没有读取密码库的工具。已识别的密码框和验证码字段会被遮蔽，仍请避开敏感网页。截图可能含有可见的敏感内容。

本机端使用专用的 Native Messaging 主机和命名管道。与当前用户同权限、能运行本机主机程序的其他软件也可能发起 MCP 请求。请只在受信任的电脑上使用。

```powershell
$dir = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Codex\FirefoxControl\desktop'
& (Join-Path $dir 'firefox-codex.exe') --status
```

连接后检查 `connected`、`versionsMatch` 和 `paused`。正常值依次为 true、true、false。`clientVersion` 是 MCP 客户端程序版本，`hostVersion` 与 `extensionVersion` 分别为连接主机和扩展上报版本。断开后未验证的字段显示 null。如果旧会话仍报告旧的主机版本或 `failed to fill whole buffer`，请完全退出旧 Codex 客户端后重新打开。

## 核对操作落在哪个窗口

1. 在要使用的 Firefox 窗口打开 `about:processes`，找到 Firefox 主进程的数字编号。不要使用网页内容子进程的编号。
2. 核对同一客户端的 `firefox_status` 或上述命令返回的 `firefoxPid`。数字相同说明主机由该 Firefox 进程启动。同一个配置的多个窗口可能共用一个主进程，操作时仍须使用对应的标签页编号。
3. 日常连接的 `channel` 应为 `desktop`。自动化套件使用 `isolated_test`。通道名称无法确认你选择的个人配置。若进程号对不上，请在错误的配置里停用此扩展，再到日常窗口载入。不要用旧的测试启动器。
4. 一个 MCP 进程核对状态后，如果扩展改由另一 Firefox 进程连接，后续操作会收到 `firefox_process_changed`。此时先重新查询状态，确认是预期的浏览器后再继续。每次浏览器重启后进程号都可能改变。

## 移除

从 Firefox 移除扩展并关闭使用中的 Codex 客户端。确认 `[mcp_servers.firefox]` 指向上述 desktop 目录后移除该配置段，或恢复该目录下的上一版 Firefox 配置段备份。当前用户的注册表项为 `Software\Mozilla\NativeMessagingHosts\io.github.bcosn.firefox_control_v2`。确认指向本包的主机清单后再移除注册项和本包文件。保留 Firefox 个人配置。
