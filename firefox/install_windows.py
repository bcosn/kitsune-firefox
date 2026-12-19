"""Register this venv's Kitsune MCP server with local Codex. No registry entries."""
from pathlib import Path
import json
import os
import sys
import tomllib

TOOLS = ["browser_tabs", "browser_snapshot", "browser_find", "browser_navigate",
         "browser_navigate_back", "browser_wait_for", "browser_click", "browser_type",
         "browser_fill_form", "browser_press_key", "browser_select_option", "browser_hover",
         "browser_take_screenshot", "browser_handle_dialog", "browser_resume", "browser_ask_user"]
ENV = {"KITSUNE_SCRIPTING": "0", "KITSUNE_ASK_BEFORE_ACT": "1", "KITSUNE_USER_TABS": "read-only",
       "KITSUNE_BRIDGE_IDLE_TIMEOUT": "900"}


def configure(cfg, exe):
    if not exe.is_file():
        raise SystemExit("Install kitsune-browser-mcp==0.9.2 in this Python environment first.")
    old = cfg.read_bytes() if cfg.exists() else b""
    original = tomllib.loads(old.decode("utf-8-sig"))
    expected = dict(command=str(exe), enabled_tools=TOOLS, env=ENV)
    current = original.get("mcp_servers", {}).get("firefox")
    if current is not None:
        if current != expected:
            raise SystemExit("An existing firefox MCP entry differs. No changes made.")
        return False
    block = '\n[mcp_servers.firefox]\ncommand = ' + json.dumps(str(exe), ensure_ascii=False)
    block += '\nenabled_tools = ' + json.dumps(TOOLS) + '\n[mcp_servers.firefox.env]\n'
    block += ''.join(f'{key} = "{val}"\n' for key, val in ENV.items())
    original.setdefault("mcp_servers", {})["firefox"] = expected
    if tomllib.loads((old + block.encode()).decode("utf-8-sig")) != original:
        raise SystemExit("Configuration validation failed. No changes made.")
    cfg.parent.mkdir(exist_ok=True, parents=True)
    with cfg.open("a+b") as handle:
        handle.seek(0)
        if handle.read() != old:
            raise SystemExit("Configuration changed. Run again.")
        handle.write(block.encode("utf-8"))
    return True


if __name__ == "__main__":
    cfg = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "config.toml"
    installed = configure(cfg, Path(sys.executable).parent / "kitsune.exe")
    print("Registered firefox. Restart your local Codex client." if installed else "Already configured.")
