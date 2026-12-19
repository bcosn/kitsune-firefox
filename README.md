# Bcosn Tab Control for Firefox

用本机 Codex 在 Firefox 中查看网页、比较多个标签页、处理选中文字或已加载的视频字幕。**0.12.0** 适用于 Windows x64 和 Firefox 142 及以上。扩展需要同版本的 Windows 本机程序。

[下载发行版](https://github.com/bcosn/kitsune-firefox/releases) · [安装与升级](firefox/INSTALL.md) · [功能对照和限制](firefox/FEATURES.md) · [数据使用与复现](firefox/REVIEW.md) · [Kitsune 上游说明](README.upstream.md) · [MIT 许可](LICENSE)

首次安装请选择 0.12.0 Release 中的 `Firefox-Control-0.12.0-Setup-x64.exe`，然后在 Firefox 中确认添加。已有相同版本的 Windows 本机程序时，只需安装该版本的签名 XPI。Mozilla 签名适用于扩展，Windows EXE 未带 Authenticode 签名。请核对下载来源和发布页的 SHA-256。旧版 0.9.2 无法配合新版主机使用。

![中英文紧凑弹窗，含浅色和深色主题](firefox/preview.png)

## 试一试

- **指定窗口**　在目标窗口点工具栏齿轮，查看主进程号和窗口号。在本机 Codex 中说「用 Firefox 在窗口 1 打开维基百科，切到前台给我看」。把 1 换成实际窗口号。目标关闭时请求会停止。
- **后台比较**　试说「用 Firefox 在后台打开 https://example.org/ 和 https://example.com/ ，对比两页的主标题，告诉我对应的标签页编号」。可并行打开或读取 2 到 6 页，每项单独报告结果。要让网页留在浏览器里，点击齿轮中的「交还全部标签页并保留页面」。
- **针对段落提问**　在网页上选中文字，右键选择「在侧栏中交给 Codex」。可用「@ 引用标签页」附加同一窗口中最多 5 页的标题和地址。输入问题并生成一次性分享，在 Codex 中说「读取 Firefox 分享，并把答案发回侧栏」，核对工具栏提示后点击「发送一次」。
- **视频字幕**　先开启字幕，或在 YouTube 展开文字记录。通过侧栏点「添加字幕」，核对实际提取的文本和时间戳。没有可读取的字幕时会提示原因。

![原文摘录、等待领取和收到回答三个阶段](firefox/sidebar-preview.png)

侧栏通过本机 MCP 客户端收发一次性分享。生成分享后仍需在 Codex 发起读取。当前版本没有集成官方桌面端的浏览器提及菜单、账号聊天同步或跨浏览器权限同步。

## 掌握权限

**0.12.0 · R2** 加入了 Windows 通知。Firefox 在后台时，任务栏和右下角通知会提醒你有多少项请求等待确认。切回原窗口或点击横幅后，在扩展内决定是否允许。点齿轮 →「网站与工具权限」→「浏览器控制」，可以发送测试通知或关闭提醒。详见[升级和通知设置](firefox/WINDOWS.md#windows-右下角提醒)。

首次请求某网站时，可拒绝、允许一次、允许本次会话或始终允许该网站。齿轮内可以修改权限、管理禁止域名、暂停控制和收回标签页。历史查询必须逐次确认。原有标签页默认只读，改变它之前还需同意接管。

![网站访问请求、齿轮面板、单次发送确认](firefox/controls.png)

未获网站授权时，列出可见网页会显示来源、编号、所属窗口和基本状态，隐藏标题、路径与查询参数。分享引用会按你选择的内容单独发送标题和地址。授权后的网页内容、表单状态、截图、历史结果或分享可能经 MCP 客户端传至模型服务。扩展可在已登录的网页中操作，请核对账号并避开敏感内容。没有直接读取 Cookie、密码库或执行任意脚本的 MCP 工具。

## 从源码构建

Windows 使用 Python 3.12、Rust MSVC、Visual Studio C++ 构建工具和 Windows SDK。在仓库根目录运行以下命令。

```powershell
py -3.12 scripts/build_firefox.py
cargo test --locked --manifest-path firefox/native/Cargo.toml
py -3.12 scripts/build_firefox_host.py --target-dir firefox/native/target
py -3.12 scripts/package_firefox.py --exe firefox/native/target/release/firefox-codex.exe
```

扩展构建仅依赖 Python 标准库。打包脚本会将源码包解压到一个全新目录，重建扩展并比较 SHA-256。完整 Windows 包中包含与扩展配套的主机、配置脚本和许可。按 [Windows 指南](firefox/WINDOWS.md) 使用生成的 `dist/Firefox-Control-0.12.0-Windows-x64.zip`。

### 构建自分发安装器

需要 Microsoft Roslyn C# 编译器、.NET Framework 4.8、OpenSSL 3、来自 Mozilla 的非公开签名 XPI 和 [Firefox 正式扩展签名根证书](https://github.com/mozilla-firefox/firefox/blob/3ad0ffca60b8f1fcfa4c0975e2ad85772d3b69af/security/manager/ssl/addons-public.pem)。仅将证书文件交给构建脚本，不需要导入系统证书库。脚本会核对根证书指纹、签名证书、扩展 ID、版本、签名清单和本次构建中所有扩展文件。请使用空输出目录。

```powershell
py -3.12 scripts/build_firefox_installer.py --exe firefox/native/target/release/firefox-codex.exe --xpi Firefox-Control-0.12.0.xpi --root-pem addons-public.pem --out dist/release
```

## 自动化测试

```powershell
node --test firefox/tests/access.test.cjs firefox/tests/context.test.cjs firefox/tests/attention.test.cjs
py -3.12 -m unittest discover -s tests -p test_build_extension.py
py -3.12 firefox/tests/test_installer.py
py -3.12 firefox/tests/test_setup_exe.py
```

浏览器集成测试需要 Firefox、PowerShell、Python 的测试依赖（含 psutil）及已编译的主机。下列命令仅用于尚未注册 0.12.0 主机的开发环境。它会先检查现有注册，仅在测试期间注册测试主机，退出时清理自己的注册并复核前一版主机。请在独立的测试配置中运行。

```powershell
$env:KITSUNE_E2E_BROWSER = "$env:ProgramFiles\Mozilla Firefox\firefox.exe"
$python = py -3.12 -c "import sys;print(sys.executable)"
.\firefox\tests\run_isolated.ps1 -TestRoot "$env:TEMP\test-host-0.12.0" -Binary .\firefox\native\target\release\firefox-codex.exe -Python $python
```

每项浏览器测试使用临时 Firefox 配置、本机测试页和独立连接，并核对主进程号。测试中的授权响应仅加入临时副本。预览图使用真实 Firefox 渲染，页面信息、回复和连接状态均为示例。

本项目复用 [Kitsune](https://github.com/junyeong-nero/kitsune) 的浏览器操作能力，保留 MIT 许可与上游署名。Bcosn Tab Control 是独立社区项目，与 OpenAI、Mozilla 无隶属关系。
