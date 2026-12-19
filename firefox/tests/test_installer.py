"""Exercise the Windows config writer on synthetic inputs in disposable folders."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import tomllib
import unittest

INSTALL = Path(__file__).resolve().parents[1] / "native/install-codex.ps1"
TOOLS = """browser_tabs browser_snapshot browser_find browser_navigate browser_navigate_back
browser_wait_for browser_click browser_type browser_fill_form browser_press_key
browser_select_option browser_hover browser_take_screenshot browser_handle_dialog
browser_resume browser_ask_user firefox_start firefox_status browser_scroll browser_history
browser_open_tabs browser_read_tabs browser_context""".split()
BEFORE = 'model = "fixture"\n[settings]\nlabel = "测试配置"\n\n'
AFTER = '[mcp_servers.example]\ncommand = "leave-me-alone"\n'


@unittest.skipUnless(sys.platform == "win32", "Windows PowerShell required")
class ConfigUpgrade(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.host = self.root / "FirefoxControl" / "desktop" / "0.12.0"
        self.host.mkdir(parents=True)
        (self.host / "firefox-codex.exe").touch()  # Presence check only. Never executed.
        self.config = self.root / "client" / "config.toml"
        self.config.parent.mkdir()
        self.backup = self.host / "previous-firefox-mcp.toml"

    def install(self, expected_error=None):
        result = subprocess.run(
            [shutil.which("pwsh.exe") or "powershell.exe", "-NoProfile", "-NonInteractive", "-File", str(INSTALL),
             "-HostDirectory", str(self.host), "-ConfigDirectory", str(self.config.parent)],
            capture_output=True, timeout=20,
        )
        self.assertEqual(result.returncode == 0, expected_error is None, result.stderr[:500])
        if expected_error:
            self.assertIn(expected_error, result.stderr)
        return self.config.read_bytes()

    def old_block(self, count=20):
        parent = self.host.parent if count == 20 else self.host.parent.parent
        command = json.dumps(str(parent / "firefox-codex.exe"), ensure_ascii=False)
        tools = json.dumps(TOOLS[:count], separators=(",", ":"))
        return (f'[mcp_servers.firefox]\ncommand = {command}\nargs = ["--mcp"]\n'
                f'enabled_tools = {tools}\ntool_timeout_sec = 135\n\n')

    def verify_config(self, data):
        config = tomllib.loads(data.decode("utf8"))
        self.assertEqual(config["settings"]["label"], "测试配置")
        self.assertEqual(config["mcp_servers"]["example"]["command"], "leave-me-alone")
        entry = config["mcp_servers"]["firefox"]
        self.assertEqual(Path(entry["command"]), self.host / "firefox-codex.exe")
        self.assertEqual(entry["enabled_tools"], TOOLS)
        self.assertEqual(entry["args"], ["--mcp"])
        self.assertEqual(entry["tool_timeout_sec"], 135)

    def test_new_install_is_idempotent(self):
        self.config.write_bytes((BEFORE + AFTER).encode("utf8"))
        data = self.install()
        self.verify_config(data)
        self.assertEqual(data, self.install())
        self.assertFalse(self.backup.exists())

    def upgrade(self, count):
        old = self.old_block(count).replace("\n", "\r\n")
        self.config.write_bytes((BEFORE + old + AFTER).encode("utf8"))
        data = self.install()
        self.verify_config(data)
        self.assertEqual(data, self.install())
        self.assertEqual(old.encode("utf8"), self.backup.read_bytes())
        self.assertTrue(data.startswith(BEFORE.encode("utf8")))
        self.assertTrue(data.endswith(AFTER.encode("utf8")))

    def test_upgrade_from_0_11(self):
        self.upgrade(20)

    def test_upgrade_from_0_10(self):
        self.upgrade(18)

    def test_custom_configuration_remains_untouched(self):
        data = (BEFORE + self.old_block().replace("135", "201") + AFTER).encode("utf8")
        self.config.write_bytes(data)
        self.assertEqual(self.install(b"Existing Firefox entry"), data)
        self.assertFalse(self.backup.exists())

    def test_refuse_duplicate_configuration(self):
        data = (BEFORE + self.old_block() * 2 + AFTER).encode("utf8")
        self.config.write_bytes(data)
        self.assertEqual(self.install(b"Multiple Firefox configurations"), data)
        self.assertFalse(self.backup.exists())

    def test_preserve_existing_backups(self):
        original = b"another managed configuration"
        self.backup.write_bytes(original)
        data = (BEFORE + self.old_block() + AFTER).encode("utf8")
        self.config.write_bytes(data)
        self.assertEqual(self.install(b"Different backup exists"), data)
        self.assertEqual(self.backup.read_bytes(), original)


if __name__ == "__main__":
    unittest.main(verbosity=2)
