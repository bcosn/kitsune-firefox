"""Package the Firefox-only fork without changing upstream build targets or IDs."""
import json
from pathlib import Path
import shutil
import tempfile

from build_extension import ROOT, build, check_signed, project_version, write_zip

ADDON_ID = "kitsune-firefox@bcosn.github.io"


def package():
    version = project_version()
    out = ROOT / "dist" / f"codex-firefox-control-{version}.zip"
    with tempfile.TemporaryDirectory() as tmp:
        path = build("signed", Path(tmp) / "addon", version)
        # "signed" is the upstream source-stripping target. Only Mozilla can sign a file.
        manifest = json.loads((path / "manifest.json").read_text(encoding="utf-8"))
        gecko = manifest["browser_specific_settings"]["gecko"]
        gecko.pop("update_url", None)
        gecko["id"] = ADDON_ID
        unused = {"cookies", "browsingData", "clipboardRead", "clipboardWrite", "downloads", "theme"}
        manifest["permissions"] = [p for p in manifest["permissions"] if p not in unused]
        manifest.pop("optional_permissions", None)
        manifest.update(
            name="Kitsune · Firefox control for Codex",
            description="Connect Firefox to local Codex via Kitsune MCP. Independent community extension by bcosn.",
            homepage_url="https://github.com/bcosn/kitsune-firefox",
        )
        manifest["browser_action"]["default_title"] = "Kitsune · Codex browser control"
        manifest["background"]["scripts"].append("background/control.js")
        (path / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        source = ROOT / "firefox"
        shutil.copytree(source / "popup", path / "popup", dirs_exist_ok=True)
        shutil.copy2(source / "control.js", path / "background")
        bg = path / "background/background.js"
        code = bg.read_text(encoding="utf-8")
        changes = [
            ("const AGENT_GROUP_TITLE = 'Kitsune';", "const AGENT_GROUP_TITLE = 'Codex';"),
            ("pendingSignIns().length + pendingHelpers;", "pendingSignIns().length + pendingHelpers + (globalThis.siteRequests?.size || 0);"),
            ("const result = await handleCommand(command);", "const result = await codexControl.dispatch(command, socket);"),
        ]
        for original, replacement in changes:
            if code.count(original) != 1:
                raise ValueError("Upstream integration point changed: " + original)
            code = code.replace(original, replacement)
        bg.write_text(code, encoding="utf-8")
        shutil.copy2(ROOT / "LICENSE", path / "LICENSE")
        shutil.copy2(source / "options.css", path / "options")
        shutil.copy2(source / "options.html", path / "options")
        options = path / "options" / "options.js"
        text = options.read_text(encoding="utf8")
        text = text[text.index("// Per-tool approvals"):]
        text = text[:text.index("// Also reflect changes")] + text[text.index("// Denied domains"):]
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
