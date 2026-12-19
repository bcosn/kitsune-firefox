"""Build the offline Windows installer from a verified Mozilla XPI and this checkout."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import tomllib

from build_firefox import ROOT, package
from build_firefox_host import verify_binary
from verify_firefox_xpi import VERSION, verify

SOURCE = ROOT / "firefox/installer"
STEM = "Firefox-Control-" + VERSION
APP_NAME = STEM + "-Setup-x64.exe"
LIBRARIES = ("mscorlib", "System", "System.Core", "System.Drawing", "System.Windows.Forms", "System.Web.Extensions")
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def invoke(args, directory):
    subprocess.run([str(a) for a in args], cwd=directory, timeout=60, check=True,
                   stdin=subprocess.DEVNULL, creationflags=FLAGS)


def compiler():
    if os.environ.get("FIREFOX_SETUP_CSC"):
        return Path(os.environ["FIREFOX_SETUP_CSC"]).resolve(strict=True)
    for env in ("ProgramFiles", "ProgramFiles(x86)"):
        folder = Path(os.environ.get(env, "C:/Program Files")) / "Microsoft Visual Studio"
        options = sorted(folder.glob("*/*/MSBuild/Current/Bin/Roslyn/csc.exe"), reverse=True)
        if options:
            return options[0]
    raise RuntimeError("Install Microsoft Roslyn or set FIREFOX_SETUP_CSC to the Roslyn csc.exe")


def compile_app(work, *, tests=False):
    # Git archives on Windows can use CRLF even when a checkout uses LF.
    # Roslyn embeds the Windows application manifest verbatim, so normalize
    # build inputs before compilation. Never rewrite any signed payload.
    for name in ("Icon.cs", "InstallCore.cs", "Setup.cs", "setup.manifest"):
        (work / name).write_bytes((SOURCE / name).read_bytes().replace(b"\r\n", b"\n"))
    lib = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319"
    flags = [compiler(), "/nologo", "/noconfig", "/nostdlib+", "/platform:x64", "/warnaserror+",
             "/langversion:7.3", "/optimize+", "/deterministic+", "/debug-", "/codepage:65001",
             "/utf8output", *[f"/reference:{lib / (name + '.dll')}" for name in LIBRARIES]]
    invoke([*flags, "/target:exe", "/out:IconBuilder.exe", "Icon.cs"], work)
    invoke([work / "IconBuilder.exe", "Setup.ico"], work)
    output = "InstallerChecks.exe" if tests else APP_NAME
    target = ["/target:exe", "/main:Bcosn.Setup.InstallerTests",
              ROOT / "firefox/tests/InstallerTests.cs"] if tests else ["/target:winexe"]
    # Embed hashes and data, never the absolute build-machine paths.
    constants, resources = [], []
    for name, resource in (("Host", "host"), ("Xpi", "extension"), ("Notices", "licenses")):
        digest = hashlib.sha256((work / resource).read_bytes()).hexdigest()
        constants.append('internal const string ' + name + 'Hash = "' + digest + '";')
        resources.append(f"/resource:{resource},{resource}")
    (work / "BuildData.cs").write_text("namespace Bcosn.Setup { static class BuildData {\n" +
                                      "\n".join(constants) + "\n} }\n", encoding="utf-8")
    invoke([*flags, *target, "/out:" + output, "/win32icon:Setup.ico",
            "/win32manifest:setup.manifest", *resources, "BuildData.cs", "InstallCore.cs", "Setup.cs"], work)
    return work / output


def licenses():
    registry = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo")) / "registry/src"
    manifest = tomllib.loads((ROOT / "firefox/native/Cargo.lock").read_text(encoding="utf-8"))
    parts = [(ROOT / "LICENSE").read_text(encoding="utf-8")]
    for crate in manifest["package"]:
        name = crate["name"] + "-" + crate["version"]
        files = sorted(registry.glob("*/" + name + "/LICENSE*"))
        if not files and crate["name"] in {"serde_json", "serde_core", "windows-sys", "windows-link",
                                            "itoa", "memchr", "zmij"}:
            raise RuntimeError("Missing crate license. Build the host on this machine first: " + name)
        for license_file in files:
            parts.extend([name + "/" + license_file.name, license_file.read_text(encoding="utf-8")])
    return "\n\n".join(parts).encode("utf-8")


def build(exe, xpi, root_pem, out):
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        # Verify the actual embedded files and publish the same bytes.
        shutil.copyfile(xpi, work / "extension")
        verify(work / "extension", package(), root_pem)
        host_digest = verify_binary(exe)
        shutil.copyfile(exe, work / "host")
        if hashlib.sha256((work / "host").read_bytes()).hexdigest() != host_digest:
            raise ValueError("The release host changed during packaging")
        status = json.loads(subprocess.check_output([str(exe), "--status"], timeout=10, creationflags=FLAGS))
        if status.get("clientVersion") != VERSION:
            raise ValueError("Wrong host version")
        (work / "licenses").write_bytes(licenses())
        program = compile_app(work)
        invoke([program, "--verify"], work)
        for path in (ROOT, work, Path.home()):
            for form in (str(path), path.as_posix()):
                for codec in ("utf-8", "utf-16le"):
                    if form.encode(codec).lower() in program.read_bytes().lower():
                        raise ValueError("Unexpected local path in installer")
        assets = {
            APP_NAME: program.read_bytes(),
            STEM + ".xpi": (work / "extension").read_bytes(),
            "README.zh-CN.md": (ROOT / "firefox/INSTALL.md").read_text(encoding="utf-8").encode("utf-8"),
            "LICENSES.txt": (work / "licenses").read_bytes(),
        }
        manifest = "".join(f"{hashlib.sha256(content).hexdigest()}  {name}\n"
                           for name, content in assets.items())
        assets["SHA256SUMS.txt"] = manifest.encode("ascii")
        if out.exists() and any(out.iterdir()):
            raise FileExistsError("Use a new or empty destination for every build")
        out.mkdir(exist_ok=True, parents=True)
        for name, content in assets.items():
            (out / name).write_bytes(content)
        print(manifest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("--exe", "--xpi", "--root-pem", "--out"):
        parser.add_argument(flag, type=Path, required=True)
    options = parser.parse_args()
    build(options.exe.resolve(), options.xpi.resolve(), options.root_pem.resolve(), options.out.resolve())
