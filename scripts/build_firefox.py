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
            if file.suffix in (".js", ".html", ".css", ".json") or file.name == "LICENSE":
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
        manifest["permissions"].append("nativeMessaging")
        manifest.pop("optional_permissions", None)
        manifest.update(
            name="Bcosn Tab Control for Firefox",
            description="Control tabs from local Codex using the Bcosn Windows host. Review site requests and pause control. Independent Kitsune fork.",
            homepage_url="https://github.com/bcosn/kitsune-firefox",
        )
        manifest["browser_action"]["default_title"] = "Bcosn Tab Control · Codex"
        manifest["background"]["scripts"].insert(0,"background/native-port.js")
        manifest["background"]["scripts"].append("background/control.js")
        (path / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        source = ROOT / "firefox"
        shutil.copytree(source / "popup", path / "popup", dirs_exist_ok=True)
        shutil.copy2(source / "control.js", path / "background")
        shutil.copy2(source / "native-port.js", path / "background")
        bg = path / "background/background.js"
        code = bg.read_text(encoding="utf-8")
        changes = [
            ("const WS_URL = 'ws://127.0.0.1:47652';", "// Native messaging only."),
            ("new WebSocket(WS_URL)", "new FirefoxNativePort()"),
            ("function cleanup() {\n  popupUsage", "function cleanup() {\n  if (ws) codexControl.clear();\n  popupUsage"),
            ("const HANDOFF_BROWSER_MS = 30000;", "const HANDOFF_BROWSER_MS = 45000;"),
            ("const AGENT_GROUP_TITLE = 'Kitsune';", "const AGENT_GROUP_TITLE = 'Codex';"),
            ("pendingSignIns().length + pendingHelpers;", "pendingSignIns().length + pendingHelpers + (globalThis.siteRequests?.size || 0);"),
            ("const result = await handleCommand(command);", "const result = await codexControl.dispatch(command, socket);"),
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
    'browser_navigate_back','browser_take_screenshot','browser_handle_dialog','browser_resume']
};
const DEFAULT_APPROVAL_TOOLS = ['browser_click','browser_press_key','browser_fill_form','browser_handle_dialog'];
""" + definitions[definitions.index("const APPROVAL_TOOLS_KEY ="):]
        tools.write_text(definitions, encoding="utf-8")
        shutil.copy2(ROOT / "LICENSE", path / "LICENSE")
        shutil.copy2(source / "options.css", path / "options")
        shutil.copy2(source / "options.html", path / "options")
        options = path / "options" / "options.js"
        text = options.read_text(encoding="utf8")
        text = text[text.index("// Per-tool approvals"):]
        text = text[:text.index("// Also reflect changes")] + text[text.index("// Denied domains"):]
        text += """
function applyAppearance(value) {
  document.documentElement.style.colorScheme=value==='system'?'light dark':value==='dark'?'dark':'light';
}
browser.storage.local.get('appearance').then(settings=>applyAppearance(settings.appearance));
browser.storage.onChanged.addListener((changes,area)=>{
  if(area==='local' && changes.appearance) applyAppearance(changes.appearance.newValue);
});
"""
        options.write_text(text, encoding="utf8")
        labels = json.loads((source / "zh-CN.json").read_text(encoding="utf-8"))
        for script in ("popup/popup.js", "options/options.js"):
            js = path / script
            content = js.read_text(encoding="utf-8")
            for original, label in labels.items():
                content = content.replace(original, label)
            js.write_text(content, encoding="utf-8")
        check_signed(path)
        return write_zip(path, out)


if __name__ == "__main__":
    print(package())
