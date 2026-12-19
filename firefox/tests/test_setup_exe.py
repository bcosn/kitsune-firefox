"""Run the installer engine with a disposable filesystem and an in-memory registry."""
import base64
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import tomllib
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from build_firefox_installer import compile_app, FLAGS
from verify_firefox_xpi import read_files, verify, verify_digests, verify_payload

TOOLS = """browser_tabs browser_snapshot browser_find browser_navigate browser_navigate_back
browser_wait_for browser_click browser_type browser_fill_form browser_press_key
browser_select_option browser_hover browser_take_screenshot browser_handle_dialog
browser_resume browser_ask_user firefox_start firefox_status browser_scroll browser_history
browser_open_tabs browser_read_tabs browser_context""".split()
BEFORE = 'model = "test"\n\n[settings]\nlabel = "我的设置"\n\n'
AFTER = '[mcp_servers.example]\ncommand = "keep"\n'


@unittest.skipUnless(sys.platform == "win32", "Requires Windows and Roslyn")
class Installer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        work = Path(tmp.name)
        # Inert marker bytes cannot be installed or run as a real host or extension.
        for name in ("host", "extension", "licenses"):
            (work / name).write_text("fixture " + name, encoding="ascii")
        cls.exe = compile_app(work, tests=True)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="setup ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "test-sandbox").touch()
        self.folder = self.root / "资料 User/Codex/FirefoxControl/desktop/0.12.0"
        self.config = self.root / "agent/config.toml"
        self.config.parent.mkdir()
        self.config.write_bytes((BEFORE + AFTER).encode())

    def call(self, case, lang="zh-CN"):
        result = subprocess.run([self.exe, case, lang], cwd=self.root, timeout=25, capture_output=True,
                                creationflags=FLAGS, stdin=subprocess.DEVNULL)
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8", errors="replace")[:650])

    def check(self):
        data = tomllib.loads(self.config.read_bytes().decode("utf-8-sig"))
        self.assertEqual(data["mcp_servers"]["firefox"], {
            "command": str(self.folder / "firefox-codex.exe"), "args": ["--mcp"],
            "enabled_tools": TOOLS, "tool_timeout_sec": 135,
        })
        info = json.loads((self.folder / "io.github.bcosn.firefox_control_v3.json").read_bytes())
        self.assertEqual(info["allowed_extensions"], ["kitsune-firefox@bcosn.github.io"])
        self.assertEqual(info["path"], data["mcp_servers"]["firefox"]["command"])
        self.assertEqual(info["type"], "stdio")
        self.assertFalse(list(self.root.rglob("*.tmp")))
        return data

    def previous(self, count):
        directory = self.folder.parent if count == 20 else self.folder.parent.parent
        command = json.dumps(str(directory / "firefox-codex.exe"), ensure_ascii=False)
        tools = json.dumps(TOOLS[:count], separators=(",", ":"))
        return (f'[mcp_servers.firefox]\ncommand = {command}\nargs = ["--mcp"]\n'
                f'enabled_tools = {tools}\ntool_timeout_sec = 135\n\n')

    def test_install_and_repeat(self):
        self.call("install")
        data = self.check()
        self.assertEqual(data["mcp_servers"]["example"]["command"], "keep")
        self.assertEqual(data["settings"]["label"], "我的设置")

    def test_installer_embeds_normalized_windows_manifest(self):
        manifest = (ROOT / "firefox/installer/setup.manifest").read_bytes().replace(b"\r\n", b"\n")
        self.assertEqual(self.exe.read_bytes().count(manifest), 1)
        self.assertNotIn(manifest.replace(b"\n", b"\r\n"), self.exe.read_bytes())

    def test_create_config_in_existing_codex_home(self):
        self.config.unlink()
        self.call("install")
        self.check()

    def test_upgrade_retains_unrelated_settings(self):
        for n in [18, 20]:
            with self.subTest(n=n):
                block = self.previous(n)
                self.config.write_bytes((BEFORE + block + AFTER).encode())
                self.call("install")
                self.check()
                self.assertEqual((self.folder / "previous-firefox-mcp.toml").read_bytes(), block.encode())
                self.assertTrue(self.config.read_bytes().endswith(AFTER.encode()))
                self.assertTrue(self.config.read_bytes().startswith(BEFORE.encode()))
                (self.folder / "previous-firefox-mcp.toml").unlink()

    def test_byte_order_mark_and_windows_newlines(self):
        old = (BEFORE + AFTER).replace("\n", "\r\n").encode("utf-8-sig")
        self.config.write_bytes(old)
        self.call("install")
        self.assertTrue(self.config.read_bytes().startswith(old))
        self.assertNotIn(b"\n", self.config.read_bytes().replace(b"\r\n", b""))
        self.check()

    def test_skip_client_setup(self):
        self.config.unlink()
        self.config.parent.rmdir()
        self.call("skip")
        self.assertFalse(self.config.exists())

    def test_custom_and_duplicate_entries_are_untouched(self):
        for text in ('[mcp_servers.firefox]\ncommand="custom"\n',
                     '[mcp_servers."firefox"]\ncommand="custom"\n',
                     '[ "mcp_servers" . firefox ]\ncommand="custom"\n',
                     'mcp_servers.firefox.command = "custom"\n',
                     self.previous(20) * 2, self.previous(20) + "[mcp_servers.firefox.env]\nKEY='fixture'\n"):
            with self.subTest(value=text[:25]):
                self.config.write_bytes(text.encode())
                self.call("reject")
                self.assertEqual(self.config.read_bytes(), text.encode())

    def test_no_overwrite_of_foreign_executable(self):
        self.folder.mkdir(parents=True)
        path = self.folder / "firefox-codex.exe"
        path.write_bytes(b"unknown")
        self.call("reject")
        self.assertEqual(path.read_bytes(), b"unknown")

    def test_different_registration(self):
        self.call("registration")
        self.assertFalse(self.folder.exists())

    def test_concurrent_change(self):
        self.call("changed")
        self.assertTrue(self.config.read_bytes().endswith(b"# updated concurrently"))
        self.assertFalse(list(self.root.rglob("*.tmp")))

    def test_rollback_after_registration_error(self):
        self.config.write_bytes((BEFORE + self.previous(20) + AFTER).encode())
        self.call("rollback")
        self.config.unlink()
        self.call("rollback")

    def test_preserve_existing_backup(self):
        self.folder.mkdir(parents=True)
        backup = self.folder / "previous-firefox-mcp.toml"
        backup.write_bytes(b"previous")
        self.config.write_bytes(self.previous(20).encode())
        self.call("reject")
        self.assertEqual(backup.read_bytes(), b"previous")

    def test_window_layout_without_installing(self):
        for lang in ["zh-CN", "en-US"]:
            self.call("preview", lang)
            for state in ("start", "finish"):
                shot = self.root / f"{state}-{lang}.png"
                self.assertGreater(shot.stat().st_size, 4096)
                if os.environ.get("SETUP_SCREENSHOTS"):
                    dest = Path(os.environ["SETUP_SCREENSHOTS"])
                    dest.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(shot, dest / shot.name)
        self.assertFalse(self.folder.exists())


class SigningChecks(unittest.TestCase):
    def test_mozilla_manifest_encoding(self):
        original = {"manifest.json": '{\n  "name": "Tab · Control",\n  "version": "0.12.0"\n}\n'.encode(),
                    "ui.js": b"original"}
        amo = b'{\n  "name": "Tab \\u00b7 Control",\n  "version": "0.12.0"\n}'
        signed = {**original, "manifest.json": amo}
        verify_payload(original, original)
        verify_payload(signed, original)
        self.assertEqual(signed["manifest.json"], amo)
        self.assertTrue(original["manifest.json"].endswith(b"\n"))

    def test_reject_modified_manifest_or_payload(self):
        original = {"manifest.json": b'{\n  "version": "0.12.0"\n}\n', "ui.js": b"original"}
        for changes in [
            {"manifest.json": b'{\n  "version": "0.12.1"\n}'},
            {"manifest.json": b'{\n  "version": "0.12.0",\n  "permissions": ["history"]\n}'},
            {"manifest.json": b'{"version":"old","version":"0.12.0"}'},
            {"ui.js": b"edited"}, {"extra.js": b"extra"}
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                verify_payload({**original, **changes}, original)
        with self.assertRaises(ValueError):
            verify_payload({"manifest.json": original["manifest.json"]}, original)

    def test_renamed_zip_cannot_be_released(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "unsigned.xpi"
            with ZipFile(file, "w") as archive:
                archive.writestr("manifest.json", "{}")
            with self.assertRaisesRegex(ValueError, "unsigned ZIP"):
                verify(file, file, file)

    def test_duplicate_and_unsafe_names(self):
        for name in ("MANIFEST.JSON", "../test", "/absolute"):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp:
                file = Path(tmp) / "invalid.xpi"
                with ZipFile(file, "w") as archive:
                    archive.writestr("manifest.json", "{}")
                    archive.writestr(name, "test")
                with self.assertRaises(ValueError):
                    read_files(file)

    def test_digest_verification(self):
        digest = lambda s: base64.b64encode(sha256(s).digest())
        mf = b"Manifest-Version: 1.0\r\n\r\nName: manifest.\r\n json\r\nSHA256-Digest: " + digest(b"{}") + b"\r\n\r\n"
        sf = b"Signature-Version: 1.0\nSHA256-Digest-Manifest: " + digest(mf) + b"\n\n"
        files = {"manifest.json": b"{}", "META-INF/manifest.mf": mf, "META-INF/mozilla.sf": sf}
        verify_digests(files)
        with self.assertRaises(ValueError):
            verify_digests({**files, "manifest.json": b"changed"})
        with self.assertRaises(ValueError):
            verify_digests({**files, "extra.js": b"extra"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
