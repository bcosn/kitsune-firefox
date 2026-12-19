"""Build the Windows x64 companion without local source paths or a PDB identifier."""
import argparse
from hashlib import sha256
import os
from pathlib import Path
import re
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
NATIVE = ROOT / "firefox/native"


def verify_binary(file):
    data = file.read_bytes()
    if len(data) < 64 or data[:2] != b"MZ":
        raise ValueError("Expected a Windows PE executable")
    offset = struct.unpack_from("<I", data, 60)[0]
    if data[offset:offset + 6] != b"PE\0\0\x64\x86":
        raise ValueError("Expected a Windows x64 executable")
    paths = (Path.home(), ROOT, Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo")).resolve())
    lowered = data.lower()
    if (re.search(rb"[a-z]:[\\/]users[\\/]", lowered)
            or any(form.encode(encoding).lower() in lowered for p in paths
                   for form in (str(p), p.as_posix()) for encoding in ("utf8", "utf-16le"))):
        raise ValueError("Local build paths found. Rebuild with scripts/build_firefox_host.py.")
    return sha256(data).hexdigest()


def build(target, offline=False):
    if sys.platform != "win32":
        raise RuntimeError("Use a Windows x64 build machine with the Rust MSVC toolchain")
    env = os.environ.copy()
    cargo = Path(env.get("CARGO_HOME", Path.home() / ".cargo")).resolve()
    flags = [
        "-Clinker=rust-lld.exe", "-Clink-arg=/timestamp:0", "-Clink-arg=/DEBUG:NONE",
        f"--remap-path-prefix={ROOT}=/project", f"--remap-path-prefix={cargo}=/cargo",
    ]
    # Preserve spaces in directory names. The flags apply only to this build.
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(flags)
    command = ["cargo", "build", "--release", "--locked", "--manifest-path",
               str(NATIVE / "Cargo.toml"), "--target-dir", str(target)]
    if offline:
        command.append("--offline")
    subprocess.run(command, env=env, cwd=ROOT, check=True)
    binary = target / "release/firefox-codex.exe"
    print(verify_binary(binary), binary)
    return binary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target-dir", type=Path, default=Path(os.environ.get("CARGO_TARGET_DIR", NATIVE / "target")))
    parser.add_argument("--offline", action="store_true", help="Use already cached Cargo dependencies")
    args = parser.parse_args()
    build(args.target_dir.resolve(), args.offline)
