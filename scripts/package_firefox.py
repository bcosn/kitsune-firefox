"""Create an unsigned Firefox ZIP, a reproducible reviewer source ZIP and Windows bundle."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from build_firefox import ROOT, package, write_zip
from build_firefox_host import verify_binary


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def checksums(files):
    return "".join(f"{digest(f)}  {f.name}\n" for f in files)


def source_zip(out, version, addon, work):
    src = work / "src"
    src.mkdir()
    for folder in ["extension", "firefox/popup", "firefox/icons", "firefox/native/src", "firefox/sidebar"]:
        for f in sorted((ROOT / folder).rglob("*")):
            if f.is_file() and f.suffix in {".js", ".html", ".css", ".svg", ".json", ".png", ".rs"}:
                dest = src / f.relative_to(ROOT)
                dest.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(f, dest)
    for item in [
        "LICENSE", "scripts/build_extension.py", "scripts/build_firefox.py", "scripts/build_firefox_host.py",
        "scripts/build_firefox_installer.py", "scripts/verify_firefox_xpi.py",
        "firefox/installer/Icon.cs", "firefox/installer/InstallCore.cs", "firefox/installer/Setup.cs",
        "firefox/installer/setup.manifest", "firefox/INSTALL.md",
        "firefox/native/Cargo.toml", "firefox/native/Cargo.lock",
        "firefox/native/install-codex.ps1", "firefox/native/install-host.ps1",
        "firefox/WINDOWS.md", "firefox/control.js", "firefox/access.js", "firefox/native-port.js",
        "firefox/context.js", "firefox/excerpt.js", "firefox/indicators.js", "firefox/attention.js",
        "firefox/ui.js", "firefox/ui.css", "firefox/options.js", "firefox/options.html", "firefox/options.css",
    ]:
        (src / item).parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(ROOT / item, src / item)
    shutil.copyfile(ROOT / "firefox/REVIEW.md", src / "README.md")
    for f in src.rglob("*"):
        if f.is_file() and f.suffix in {".py", ".rs", ".ps1", ".toml", ".lock", ".md", ".cs", ".manifest"}:
            f.write_bytes(f.read_bytes().replace(b"\r\n", b"\n"))
    archive = write_zip(src, out / f"Firefox-Control-{version}-review-source.zip")
    with ZipFile(archive) as z:
        if z.testzip() is not None:
            raise ValueError("Source ZIP failed integrity check")
        z.extractall(work / "clean")
    subprocess.run([sys.executable, "scripts/build_firefox.py"], cwd=work / "clean", check=True)
    rebuilt = work / "clean/dist" / f"codex-firefox-control-{version}.zip"
    if digest(rebuilt) != digest(addon):
        raise ValueError("Source ZIP does not reproduce extension")
    print("Source rebuild OK", digest(rebuilt))
    return archive


def windows_zip(out, version, addon, exe, work):
    import tomllib
    verify_binary(exe)
    status = json.loads(subprocess.check_output([str(exe), "--status"], timeout=6))
    if status.get("clientVersion") != version:
        raise ValueError("Executable version does not match add-on")
    win = work / "Windows"
    win.mkdir()
    native = ROOT / "firefox/native"
    inputs = [exe, addon, native / "setup.ps1", native / "install-host.ps1", native / "install-codex.ps1"]
    files = []
    for source in inputs:
        staged = win / source.name
        data = source.read_bytes()
        if source.suffix == ".ps1":
            data = data.replace(b"\r\n", b"\n")
        staged.write_bytes(data)
        files.append(staged)
    shutil.copyfile(ROOT / "LICENSE", win / "LICENSE")
    guide = (ROOT / "firefox/WINDOWS.md").read_bytes().replace(b"\r\n", b"\n")
    (win / "README.zh-CN.md").write_bytes(guide)
    registry = Path(os.environ.get("CARGO_HOME", str(Path.home() / ".cargo"))) / "registry/src"
    for crate in tomllib.loads((native / "Cargo.lock").read_text(encoding="utf8"))["package"]:
        name = f"{crate['name']}-{crate['version']}"
        for file in registry.glob("*/" + name + "/LICENSE*"):
            if file.is_file():
                dest = win / "licenses" / name / file.name
                dest.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(file, dest)
    for name in ["windows-sys", "serde_json"]:
        if not list((win / "licenses").glob(name + "-*/LICENSE*")):
            raise ValueError("Missing Rust dependency licenses. Package from the Cargo build machine.")
    (win / "SHA256SUMS.txt").write_bytes(checksums(files).encode("ascii"))
    archive = write_zip(win, out / f"Firefox-Control-{version}-Windows-x64.zip")
    with ZipFile(archive) as z:
        if z.testzip() is not None or any(z.read(f.name) != f.read_bytes() for f in files):
            raise ValueError("Windows package mismatch")
    return archive


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    parser.add_argument("--exe", type=Path, help="Windows release firefox-codex.exe built from this checkout")
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(exist_ok=True, parents=True)
    built = package()
    with ZipFile(built) as z:
        version = json.loads(z.read("manifest.json"))["version"]
    extension = out / f"Firefox-Control-{version}.zip"
    shutil.copyfile(built, extension)
    with TemporaryDirectory() as directory:
        work = Path(directory)
        files = [extension, source_zip(out, version, extension, work)]
        if args.exe:
            files.append(windows_zip(out, version, extension, args.exe.resolve(), work))
    (out / f"Firefox-Control-{version}-SHA256SUMS.txt").write_bytes(checksums(files).encode("ascii"))
    print(checksums(files))
