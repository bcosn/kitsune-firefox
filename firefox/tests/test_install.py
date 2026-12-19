import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import install_windows as install


class ConfigTest(unittest.TestCase):
    def test_append_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "config.toml"
            old = b'# private comment\n[mcp_servers.example]\ncommand="test"'
            cfg.write_bytes(old)
            exe = Path(tmp) / "kitsune.exe"
            exe.touch()
            self.assertTrue(install.configure(cfg, exe))
            new = cfg.read_bytes()
            self.assertTrue(new.startswith(old))
            self.assertFalse(install.configure(cfg, exe))
            self.assertEqual(new, cfg.read_bytes())
            entry = tomllib.loads(new.decode())["mcp_servers"]["firefox"]
            self.assertEqual(entry["env"]["KITSUNE_SCRIPTING"], "0")
            self.assertEqual(entry["env"]["KITSUNE_ASK_BEFORE_ACT"], "1")
            self.assertNotIn("browser_run_python",entry["enabled_tools"])

    def test_no_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Path(tmp) / "config.toml"
            old = b'[mcp_servers.firefox]\ncommand="other"'
            cfg.write_bytes(old)
            with self.assertRaises(SystemExit):
                install.configure(cfg, Path(sys.executable))
            self.assertEqual(cfg.read_bytes(),old)


if __name__ == "__main__":
    unittest.main(verbosity=2)
