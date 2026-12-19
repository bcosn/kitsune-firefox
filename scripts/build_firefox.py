"""Package the Firefox-only fork without changing upstream build targets or IDs."""
import json
from pathlib import Path
import shutil
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from build_extension import ROOT, build, check_signed

ADDON_ID = "kitsune-firefox@bcosn.github.io"


def write_zip(folder, path):
    """Keep review builds stable across checkouts, including Windows line endings."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "w") as archive:
        for file in sorted((f for f in folder.rglob("*") if f.is_file()),
                           key=lambda f: f.relative_to(folder).as_posix()):
            info = ZipInfo(file.relative_to(folder).as_posix(), (2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            data = file.read_bytes()
            if file.suffix in (".js", ".html", ".css", ".json", ".svg") or file.name == "LICENSE":
                data = data.replace(b"\r\n", b"\n")
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    return path


def package():
    import tomllib
    version = tomllib.loads((ROOT / "firefox/native/Cargo.toml").read_text(encoding="utf8"))["package"]["version"]
    out = ROOT / "dist" / f"codex-firefox-control-{version}.zip"
    with tempfile.TemporaryDirectory() as tmp:
        path = build("signed", Path(tmp) / "addon", version)
        # "signed" is the upstream source-stripping target. Only Mozilla can sign a file.
        manifest = json.loads((path / "manifest.json").read_text(encoding="utf-8"))
        gecko = manifest["browser_specific_settings"]["gecko"]
        gecko.pop("update_url", None)
        gecko["id"] = ADDON_ID
        gecko["data_collection_permissions"] = {
            "required": ["browsingActivity", "websiteContent", "websiteActivity"]
        }
        unused = {"cookies", "browsingData", "clipboardRead", "clipboardWrite", "downloads", "theme"}
        manifest["permissions"] = [p for p in manifest["permissions"] if p not in unused]
        manifest["permissions"].extend(["nativeMessaging", "menus", "notifications"])
        manifest["incognito"] = "not_allowed"
        manifest["sidebar_action"] = {
            "default_title": "Bcosn Tab Control",
            "default_panel": "sidebar/share.html",
            "default_icon": "icons/control.svg",
            "open_at_install": False,
        }
        manifest["optional_permissions"] = ["history"]
        manifest["options_ui"]["open_in_tab"] = True
        manifest["icons"] = {"48":"icons/control.svg","96":"icons/control.svg"}
        manifest["browser_action"]["default_icon"] = {"16":"icons/control.svg","32":"icons/control.svg"}
        manifest["browser_action"]["theme_icons"] = [
            {"size":n,"light":"icons/control-white.svg","dark":"icons/control.svg"} for n in (16,32)
        ]
        manifest.update(
            name="Bcosn Tab Control for Firefox",
            description="Control tabs from local Codex using the Bcosn Windows host. Review site requests and pause control. Independent Kitsune fork.",
            homepage_url="https://github.com/bcosn/kitsune-firefox",
        )
        manifest["browser_action"]["default_title"] = "Bcosn Tab Control · Codex"
        manifest["background"]["scripts"].insert(0,"background/native-port.js")
        manifest["background"]["scripts"].extend(["background/access.js", "background/control.js",
            "background/indicators.js", "background/context.js", "background/attention.js"])
        (path / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        source = ROOT / "firefox"
        shutil.rmtree(path / "popup")
        shutil.copytree(source / "popup", path / "popup")
        shutil.copytree(source / "sidebar", path / "sidebar")
        shutil.rmtree(path / "icons")
        shutil.copytree(source / "icons", path / "icons")
        for item in ["ui.css", "ui.js"]:
            shutil.copy2(source / item, path)
        shutil.copy2(source / "access.js", path / "background")
        shutil.copy2(source / "control.js", path / "background")
        shutil.copy2(source / "native-port.js", path / "background")
        for item in ["indicators.js", "context.js", "attention.js"]:
            shutil.copy2(source / item, path / "background")
        bg = path / "background/background.js"
        code = bg.read_text(encoding="utf-8")
        changes = [
            # Keep every tab of one request in the normal window chosen before
            # approval. A closed target must never fall back to another window.
            ("async function createTab(url, { wait = false, timeout = 15000, ownerId = null } = {}) {",
             "async function createTab(url, { wait = false, timeout = 15000, ownerId = null, windowId = null } = {}) {"),
            ("    const windowId = await lastFocusedWindowId();",
             """    const win = Number.isSafeInteger(windowId) ? await browser.windows.get(windowId).catch(() => null) : null;
    if (!win || !isNewTabWindow(win)) return { error:'The selected Firefox window is unavailable.', code:'window_unavailable', retryable:false };"""),
            ("""    // The chosen window may close before tabs.create; then the browser picks one.
    const tab = windowId == null ? await browser.tabs.create(createProps)
      : await browser.tabs.create({ ...createProps, windowId, ...(index == null ? {} : { index }) })
        .catch(() => browser.tabs.create(createProps));""",
             """    const tab = await browser.tabs.create({ ...createProps, windowId, ...(index == null ? {} : { index }) })
      .catch(() => null);
    if (!tab) return { error:'Could not open a tab in the selected window.', code:'tab_creation_failed', retryable:false };"""),
            ("  const value = agentTabOwners.get(tabId) == null ?",
             "  globalThis.controlIndicators?.render(tabId);\n  const value = agentTabOwners.get(tabId) == null ?"),
            ("  agentTabs.delete(tabId);\n  agentTabOwners.delete(tabId);\n  browser.sessions?.removeTabValue",
             "  agentTabs.delete(tabId);\n  agentTabOwners.delete(tabId);\n  globalThis.controlIndicators?.render(tabId);\n  browser.sessions?.removeTabValue"),
            ("const WS_URL = 'ws://127.0.0.1:47652';", "// Native messaging only."),
            ("new WebSocket(WS_URL)", "new FirefoxNativePort()"),
            ("function cleanup() {\n  popupUsage", "function cleanup() {\n  if (ws) codexControl.clear();\n  popupUsage"),
            ("const HANDOFF_BROWSER_MS = 30000;", "const HANDOFF_BROWSER_MS = 45000;"),
            ("const AGENT_GROUP_TITLE = 'Kitsune';", "const AGENT_GROUP_TITLE = 'Codex';"),
            ("pendingSignIns().length + pendingHelpers;", "pendingSignIns().length + pendingHelpers + (globalThis.siteRequests?.size || 0);"),
            ("const result = await handleCommand(command);", "const result = await codexControl.dispatch(command, socket);"),
            ("// Paused (#762) with nothing pending", "globalThis.showControlRequest?.(count);\n  // Paused (#762) with nothing pending"),
            ("request.timer = setTimeout(() => handoffFallback(request), HANDOFF_BROWSER_MS);",
             "request.expires = Date.now() + HANDOFF_BROWSER_MS;\n    request.timer = setTimeout(() => finishHandoff(request, handoffError('expired')), HANDOFF_BROWSER_MS);"),
            ("title: r.title, url: r.url, reason: r.reason", "title: r.title, url: r.url, reason: r.reason, expires: r.expires"),
            ("request.timer = setTimeout(() => finishToolApproval(request, toolApprovalError(tool)), ms);",
             "request.expires = Date.now() + ms;\n    request.timer = setTimeout(() => finishToolApproval(request, toolApprovalError(tool)), ms);"),
            ("  toolApprovalRequests.set(request.id, request);",
             "  request.windowId = params.windowId;\n  request.tabId = params.tabId;\n  toolApprovalRequests.set(request.id, request);"),
            ("tool: r.tool, clientName: r.clientName, summary: r.summary", "tool: r.tool, clientName: r.clientName, summary: r.summary, expires: r.expires"),
            ("'Kitsune (paused)'", "'Bcosn Tab Control · Codex (paused)'"),
            ("'Kitsune is paused by the user; nothing was done'", "'Firefox control is paused by the user; nothing was done'"),
            ("ownerId.slice(0, 24)", "ownerId.slice(-4)"),
            ("if (ws && ws.readyState === WebSocket.OPEN) {\n          ws.send(JSON.stringify({ id: cmdId, result }));", "if (ws === socket && ws.readyState === WebSocket.OPEN) {\n          ws.send(JSON.stringify({ id: cmdId, result }));"),
            ("if (cmdId && ws && ws.readyState === WebSocket.OPEN)", "if (cmdId && ws === socket && ws.readyState === WebSocket.OPEN)"),
        ]
        for original, replacement in changes:
            if code.count(original) != 1:
                raise ValueError("Upstream integration point changed: " + original)
            code = code.replace(original, replacement)
        bg.write_text(code, encoding="utf-8")
        tools = path / "background/tool-approvals.js"
        definitions = tools.read_text(encoding="utf-8")
        definitions = """const KITSUNE_TOOL_GROUPS = {
  core: ['browser_navigate','browser_tabs','browser_snapshot','browser_find','browser_click','browser_type',
    'browser_fill_form','browser_press_key','browser_select_option','browser_hover','browser_wait_for',
    'browser_navigate_back','browser_take_screenshot','browser_handle_dialog','browser_resume','browser_scroll']
};
const DEFAULT_APPROVAL_TOOLS = ['browser_click','browser_press_key','browser_fill_form','browser_handle_dialog'];
""" + definitions[definitions.index("const APPROVAL_TOOLS_KEY ="):]
        tools.write_text(definitions, encoding="utf-8")
        shutil.copy2(ROOT / "LICENSE", path / "LICENSE")
        shutil.copy2(source / "options.css", path / "options")
        shutil.copy2(source / "options.html", path / "options")
        shutil.copy2(source / "options.js", path / "options")
        # The desktop tools never need to edit credentials. Reuse Firefox-side
        # sensitive-field detection for the write path as well as for snapshots.
        content = path / "content/content.js"
        body = content.read_text(encoding="utf8")
        guards = [
            ("  function refuseFieldWrite(el) {",
             """  function privateField() {
    return { error:'Enter sensitive information directly in Firefox.', code:'sensitive_field', retryable:false };
  }

  function refuseFieldWrite(el) {
    if (isSensitiveField(el)) return privateField();"""),
            ("    const target = fillDestination(el);\n    if (!FILL_TAGS.includes(target.tagName)) {",
             "    const target = fillDestination(el);\n    if (isSensitiveField(target)) return privateField();\n    if (!FILL_TAGS.includes(target.tagName)) {"),
            ("    if (!target) return notFound('No target');\n    lastActedElement = selector",
             "    if (!target) return notFound('No target');\n    if (isSensitiveField(target)) return privateField();\n    lastActedElement = selector"),
            ("    if (Array.isArray(values)) return selectOptions(el, values);",
             "    if (isSensitiveField(el)) return privateField();\n    if (Array.isArray(values)) return selectOptions(el, values);"),
            ("    if (!fieldMap || typeof fieldMap !== 'object') return { error: 'fields must be an object' };",
             """    if (!fieldMap || typeof fieldMap !== 'object') return { error: 'fields must be an object' };
    for (const key of Object.keys(fieldMap)) {
      let item;
      try { item = resolveFormField(key, first); } catch { continue; }
      if (item && isSensitiveField(getFillTarget(item))) return privateField();
    }"""),
        ]
        for before, after in guards:
            if body.count(before) != 1:
                raise ValueError("Sensitive field hook changed: " + before)
            body = body.replace(before, after)
        body += "\n;\n" + (source / "excerpt.js").read_text(encoding="utf8")
        content.write_text(body, encoding="utf8")
        check_signed(path)
        return write_zip(path, out)


if __name__ == "__main__":
    print(package())
