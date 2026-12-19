# Bcosn Tab Control for Firefox

Version 0.11.0 · Windows x64 host 0.11.0 · Firefox desktop 142 or newer

## Summary for the listing

Use local Codex to read authorized pages, work in background tabs, and request control of existing tabs. Requires a separate Windows program.

## Description

Bcosn Tab Control is an independent community fork of Kitsune. This distribution contains a Windows Rust MCP server, a Firefox Native Messaging host, and a browser extension. It is not affiliated with OpenAI or Mozilla. It does not add a sidebar, model selector, or API key field. The companion and extension are free. Your chosen Codex client or model service may require a separate account or paid plan.

The extension displays website access requests, tool approvals, a pause switch, active agent tabs and saved site approvals. Existing tabs are read-only for new sessions until control is requested and approved. Site approval and tab handoff are separate controls. The version submitted for consideration follows the system by default, with light and dark overrides in Settings.

Differences from upstream Kitsune include a Windows native transport with a same-executable named pipe, a fixed set of 20 local MCP tools, explicit origin prompts on supported page operations, an independent ID, no upstream update URL, fewer browser permissions and a dedicated toolbar control interface. The extension does not expose general-purpose script execution.

## Privacy notice

The add-on handles browsing activity, website content and page interactions to carry out browser tasks. Listing web tabs can expose titles and URL paths before page-level authorization. Commands may return page text, accessible structure, form state, selected values, images, screenshots and operation results. This data can contain personal or confidential information. Avoid running tasks on sensitive pages, especially login, payment, health and private communication pages. Cross-origin frames, redirects and the results of actions may contain data from other sites. Origin approval is not a browser sandbox.

Firefox passes information to the local Windows host via Native Messaging. The host communicates with the installed MCP executable via a local named pipe. No network listener, hosted analytics or developer-operated data collection service is required by this transport. A connected MCP client can transmit results to its model service or retain them under its own terms. Check that client's configuration and retention settings. Other local applications able to run the installed executable under the same account may also act as MCP clients. The native host is restricted to the extension ID in the supplied native manifest.

A session grant is scoped to a single MCP process. It ends when the client closes normally, the native connection is lost or the user pauses control. A client may reuse a process for more than one task. Persistent website grants are exact origins. A domain block also covers its subdomains, overrides allow-all, and removes matching stored approvals. Allow-all requires a second explicit choice in extension settings. It does not approve history, handoffs or user-selected tools.

Browser history is optional. Every search requires a specific approval in the settings tab and, when necessary, the Firefox permission dialog. The extension requests no bookmarks, downloads, clipboard, cookies or password-manager access. Only the local browser queries the history database. The requested term, up to ten matching HTTP(S) addresses without query strings or fragments, their titles and last visit times can reach the local client. Searches cover the past 24 hours. The extension requests removal of the optional permission in a finally block, and the next search must be approved even if Firefox retained permission. A title or path may still contain sensitive information.

Approved origins, tool preferences, theme and domain rules are stored locally. Remove approvals or pause new operations using the toolbar gear. An already running operation may complete. Disable or remove the extension to disconnect it. Removing the add-on does not erase data already sent to a client or service.

## Permissions and architecture

- Native messaging connects only to `io.github.bcosn.firefox_control_v2`. The host allows `kitsune-firefox@bcosn.github.io`.
- Web page access, tabs and content scripts enable snapshots, element interaction, and captures on user-selected sites. Request interception enforces navigation restrictions. The released control layer refuses non-HTTP(S) page targets.
- Storage and sessions maintain settings and tab state. Alarms and tab groups support lifecycle management and agent tab organization.
- The toolbar popup has a compact status view, a gear menu and a dedicated settings tab. When Firefox is focused, pending requests can open the popup automatically. The toolbar badge remains available if the popup is blocked. An approved new tab is in the background unless foreground is explicitly requested. Existing tabs are read-only without a separate handoff. Pinned and handed-off tabs are protected from client close operations.
- The release package excludes upstream development-only code. The companion executable and installer stay outside the extension ZIP. The extension cannot install the native application.
- Each command comes from an explicit MCP tool with typed argument validation. The client cannot supply raw native actions, arbitrary scripts, or an override of the read-only flag.

## Reproducing the add-on

The source ZIP contains the MIT license, upstream extension inputs, Firefox overlay, build scripts, Rust sources and Cargo.lock. No secrets, browser profiles or user-specific configurations are required. Extract it to an empty directory. Run these commands from its root.

```powershell
py -3.12 scripts/build_firefox.py
```

Python 3.12 and its standard library are build tools only. No pip dependencies are needed to build the add-on. Compare the files in `dist/codex-firefox-control-0.11.0.zip` with the submitted ZIP. The ZIP writer uses sorted names, fixed timestamps and normalized text line endings. Compression can vary by zlib version. The build strips upstream development-only JS and the Chrome directory, applies small hooks to the background, replaces the WebSocket transport with the native port, inserts Firefox-specific settings and label translations, and checks the result for dynamic code execution.

## Building the companion

Use Windows x64, Rust stable MSVC (tested with 1.100.1), Microsoft C++ build tools and the Windows SDK.

```powershell
Set-Location firefox/native
$env:RUSTFLAGS='-C linker=rust-lld.exe'
cargo test --release --locked
cargo build --release --locked
.\install-host.ps1 -Binary .\target\release\firefox-codex.exe
```

The installer writes the executable and a host manifest under the user's Documents/Codex/FirefoxControl/desktop folder. It registers the manifest in the current user's Mozilla NativeMessagingHosts key. The optional `install-codex.ps1` configures the user's local Codex MCP entry. Reviewer testing does not require that second script, any Codex account, or credentials.

## Version and upgrade checks

The extension reports its manifest version when the native port opens. After startup, run `--status` and verify that both `hostVersion` and `extensionVersion` are 0.11.0 and `versionsMatch` is true. The legacy `version` field denotes the host. A disconnected host cannot determine the extension version. Close the previous MCP client and Firefox before replacing binaries, then start fresh processes. The local pipe verifies peer executable paths.

The Windows host identifies its Firefox parent using process names and IDs only. Compare `firefoxPid` with the browser process shown by `about:processes` in the intended profile. Several windows may share this PID. The host does not inspect personal profile files, window titles or browser command lines to identify its parent. The `desktop` channel is the default transport, not proof of the selected profile. The automated suite uses a separate `isolated_test` pipe per fixture and checks the parent against the process tree it started. A status query in an MCP session pins the observed Firefox PID. If a different browser connects before the next command, the host refuses it with `firefox_process_changed`. Check the new PID using `firefox_status` before continuing.

## Functional test for reviewers

1. Install the companion in a disposable Windows user account. Use just one Firefox desktop profile with the add-on active. Install the submitted ZIP as a temporary extension or install the signed XPI. Open its toolbar popup. The indicator refers to local host connectivity.
2. From the source folder run `powershell` with the following commands, or use any stdio MCP client. Open the toolbar popup when its badge appears. Use a public example page only. Reject the first request and allow the next one. Website prompts expire after 45 seconds. Keep the tab ID returned by the second request.
3. For a snapshot, use the returned numeric tab ID in place of 123. Select This session for the second request. The snapshot should then work without a new site prompt. Pause in the toolbar and repeat the snapshot to confirm refusal. Resume, then close test tabs in the toolbar.

```powershell
$exe=Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Codex\FirefoxControl\desktop\firefox-codex.exe'
& $exe --status
& $exe --mcp
```

Send the following lines to the running executable one at a time. Stop the program after the test.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"review","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":20,"method":"tools/call","params":{"name":"firefox_status","arguments":{}}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"browser_navigate","arguments":{"url":"https://example.org/"}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"browser_navigate","arguments":{"url":"https://example.org/","foreground":true}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"browser_snapshot","arguments":{"tab_id":123}}}
```

## Additional checks

- Click the gear and open Website and tool permissions. Add example.org to Blocked. A new navigation should be rejected even if previously allowed. Remove the block. The next request should ask again.
- Use only an isolated test profile for history. Visit a public test site. Send the following request in the same MCP client. The popup must offer a decline and a review button. Decline and verify no results. Repeat only to test the positive path with a new request ID. Review the query in Settings, approve once, and confirm any Firefox browser prompt. A new search must ask again.
- Release an owned test tab with the second command, replacing 123 with its ID. The tab should remain open. Attempting to type into it should require a handoff.

```jsonl
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"browser_history","arguments":{"query":"example.org"}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"browser_tabs","arguments":{"action":"release","tab_id":123}}}
```

## Review and distribution status

Unsigned review candidate. The developer must sign in to the Mozilla Developer Hub, choose listed or unlisted distribution and complete Mozilla's review. Before a public listing, provide a stable download and instructions for the matching Windows host, publish the privacy notice and label screenshots as previews. The earlier GitHub 0.9.2 release uses a different transport. Do not use its installer to test 0.11.x.
