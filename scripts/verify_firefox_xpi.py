"""Verify a Mozilla-signed XPI before packaging. Never modify the signed bytes."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import tempfile
from zipfile import ZipFile

# The production AddonsPublicRoot certificate distributed in Firefox.
# https://github.com/mozilla-firefox/firefox/blob/3ad0ffca60b8f1fcfa4c0975e2ad85772d3b69af/security/manager/ssl/addons-public.pem
ROOT_SHA256 = "c8a80e9afaef4e219b6fb5d7a71d0f101223bac5001ac28f9b0d43dc59a106db"
ID = "kitsune-firefox@bcosn.github.io"
VERSION = "0.12.0"
REQUIRED = {"META-INF/mozilla.rsa", "META-INF/mozilla.sf", "META-INF/manifest.mf"}
OPTIONAL = {"META-INF/cose.sig", "META-INF/cose.manifest"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_files(path):
    with ZipFile(path) as z:
        require(sum(e.file_size for e in z.infolist()) < 24 * 1024 * 1024, "Unexpected XPI size")
        members = {}
        names = set()
        for entry in z.infolist():
            name = entry.filename
            if entry.is_dir():
                continue
            require(not name.startswith("/") and "\\" not in name and ":" not in name and
                    not {".", "..", ""}.intersection(name.split("/")), "Invalid XPI path")
            require(name.casefold() not in names, "Duplicate file in XPI")
            names.add(name.casefold())
            members[name] = z.read(entry)
        return members


def sections(data):
    """Read JAR manifests including wrapped names, rejecting ambiguous fields."""
    lines = data.replace(b"\r\n", b"\n").replace(b"\n ", b"").decode("utf-8")
    for section in lines.strip().split("\n\n"):
        values = {}
        for line in section.splitlines():
            key, sep, value = line.partition(": ")
            key = key.lower().replace("sha-256", "sha256")
            require(sep and key not in values, "Invalid JAR field")
            values[key] = value
        yield values


def digest(data):
    return base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


def verify_digests(files):
    mf = files["META-INF/manifest.mf"]
    sf = list(sections(files["META-INF/mozilla.sf"]))
    require(len(sf) == 1 and sf[0].get("sha256-digest-manifest") == digest(mf),
            "Signed manifest digest does not match")
    remaining = set(files) - REQUIRED
    header, *entries = sections(mf)
    require(header.get("manifest-version") == "1.0", "Invalid signed manifest")
    for entry in entries:
        name = entry.get("name")
        require(name in remaining, "Unexpected entry in signed manifest")
        require(entry.get("sha256-digest") == digest(files[name]), "Signed file changed: " + name)
        remaining.remove(name)
    require(not remaining, "Signed manifest does not cover all payload files")


def verify_signature(files, root):
    # Normalize the single pinned production certificate before passing it to OpenSSL.
    pem = root.read_text(encoding="ascii").strip()
    der = ssl.PEM_cert_to_DER_cert(pem)
    require(hashlib.sha256(der).hexdigest() == ROOT_SHA256, "Wrong Mozilla signing root")
    openssl = shutil.which("openssl") or str(Path(os.environ.get("ProgramFiles", "C:/Program Files")) /
                                            "Git/usr/bin/openssl.exe")
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "amo.pem").write_text(ssl.DER_cert_to_PEM_cert(der), encoding="ascii")
        (work / "signature").write_bytes(files["META-INF/mozilla.rsa"])
        (work / "signed.sf").write_bytes(files["META-INF/mozilla.sf"])
        # Constrain the signer to Firefox's dedicated add-on signing root.
        subprocess.run([openssl, "cms", "-verify", "-binary", "-inform", "DER",
                        "-in", "signature", "-content", "signed.sf", "-purpose", "any",
                        "-CAfile", "amo.pem", "-no-CApath", "-no-CAstore",
                        "-out", "verified.sf", "-signer", "signer.pem"], check=True, cwd=work, timeout=20)
        cert = (work / "signer.pem").read_bytes()
        require(cert.count(b"BEGIN CERTIFICATE") == 1, "Unexpected signer count")
        subject = subprocess.check_output([openssl, "x509", "-in", "signer.pem", "-subject", "-noout",
                                           "-nameopt", "sep_multiline,sname"], cwd=work, timeout=10)
        common_names = [line.strip()[3:] for line in subject.decode("utf-8").splitlines()
                        if line.strip().startswith("CN=")]
        require(common_names == [ID], "Signer does not match extension ID")
        require((work / "verified.sf").read_bytes() == files["META-INF/mozilla.sf"], "Bad signed content")


def verify_payload(files, reviewed):
    """Allow AMO's serialization of the reviewed manifest, never a change of content."""
    # AMO reserializes manifest.json with escaped non-ASCII characters and no
    # final newline. Derive that exact byte string from the trusted input only.
    # All other files, their paths and the signed XPI itself remain unchanged.
    actual = {k: v for k, v in files.items() if k not in REQUIRED | OPTIONAL}
    expected = reviewed.copy()
    manifest = expected.pop("manifest.json")
    signed_manifest = actual.pop("manifest.json", None)
    amo = json.dumps(json.loads(manifest), ensure_ascii=True, indent=2).encode("ascii")
    require(signed_manifest in (manifest, amo), "Manifest differs from the reviewed build")
    require(actual == expected, "Extension files differ from the reviewed build")


def verify(xpi, original, root):
    files = read_files(xpi)
    require(REQUIRED <= set(files), "An unsigned ZIP cannot be used as a release XPI")
    metadata = {name for name in files if name.startswith("META-INF/")}
    require(metadata in (REQUIRED, REQUIRED | OPTIONAL), "Unexpected signature metadata")
    manifest = json.loads(files["manifest.json"])
    gecko = manifest["browser_specific_settings"]["gecko"]
    require(gecko["id"] == ID and manifest["version"] == VERSION, "Wrong extension or version")
    require("update_url" not in gecko, "Unexpected custom update server")
    verify_payload(files, read_files(original))
    verify_digests(files)
    verify_signature(files, root)
    print("Verified signed XPI", ID, VERSION, hashlib.sha256(xpi.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--xpi", type=Path, required=True)
    parser.add_argument("--original", type=Path, required=True)
    parser.add_argument("--root-pem", type=Path, required=True)
    opts = parser.parse_args()
    verify(opts.xpi, opts.original, opts.root_pem)
