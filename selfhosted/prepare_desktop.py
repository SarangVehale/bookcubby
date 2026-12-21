#!/usr/bin/env python3
"""Give a desktop build the fork's own identity. Run from apps/readest-app.

Edits the checkout in place (meant for CI). Upstream's name, application id,
deep links, update artifacts, Apple team and Windows shell extension must not
ship in this app. Fails loudly if upstream moved something it replaces.
"""

import json
import os
import re
import sys
from pathlib import Path

from google_oauth import redirect_scheme

NAME = os.environ.get("STORE_APP_NAME") or "BookCubby"
APP_ID = os.environ.get("STORE_APP_ID") or "io.github.sarangvehale.bookcubby"

CONF = Path("src-tauri/tauri.conf.json")
WINDOWS_CONF = Path("src-tauri/tauri.windows.conf.json")
LIB = Path("src-tauri/src/lib.rs")


def replace_exactly(text: str, old: str, new: str, count: int) -> str:
    found = text.count(old)
    if found != count:
        sys.exit(f"expected {count} of {old!r} in {LIB}, found {found}")
    return text.replace(old, new)


def rename_plist(path: Path) -> None:
    """Upstream's name in the text people are shown, such as permission prompts."""
    text = path.read_text()
    renamed = re.sub(
        r"<string>[^<]*</string>",
        lambda m: re.sub(r"\bReadest\b", NAME, m[0]),
        text,
    )
    path.write_text(renamed)


def main() -> None:
    conf = json.loads(CONF.read_text())
    conf["productName"] = NAME
    conf["mainBinaryName"] = NAME.lower().replace(" ", "-")
    conf["identifier"] = APP_ID
    conf["build"]["beforeBuildCommand"] = "pnpm build"
    # Signed update files need the private key; a build without it has none.
    conf["bundle"]["createUpdaterArtifacts"] = bool(
        os.environ.get("TAURI_SIGNING_PRIVATE_KEY")
    )
    conf["bundle"]["iOS"].pop("developmentTeam")
    conf["bundle"]["windows"].pop("nsis")
    # Without any signature on the bundle, macOS calls a downloaded app
    # "damaged" on Apple silicon. An ad-hoc signature costs nothing and leaves
    # the ordinary unidentified-developer prompt. It is not notarisation.
    conf["bundle"]["macOS"]["signingIdentity"] = "-"
    conf["bundle"]["macOS"]["hardenedRuntime"] = False
    for entry in conf["bundle"]["fileAssociations"]:
        if entry["name"] == "Readest Book Package":
            entry["name"] = entry["description"] = f"{NAME} Book Package"
    conf["plugins"]["cli"]["description"] = f"{NAME} CLI"
    scheme = redirect_scheme()
    schemes = [scheme] if scheme else []
    conf["plugins"]["deep-link"] = {"mobile": [], "desktop": {"schemes": schemes}}
    # This repository's own releases and key; never upstream's. The manifest
    # sits on one fixed release that each stable release overwrites.
    repository = os.environ.get("GITHUB_REPOSITORY") or "SarangVehale/bookcubby"
    updates = os.environ.get("UPDATES_TAG") or "updates"
    conf["plugins"]["updater"] = {
        "pubkey": Path(__file__).with_name("updater.pub").read_text().strip(),
        "endpoints": [
            f"https://github.com/{repository}/releases/download/{updates}/latest.json"
        ],
    }
    CONF.write_text(json.dumps(conf, indent=2) + "\n")

    # Do not package upstream's File Explorer thumbnail DLL; the app hides
    # that setting in standalone builds.
    WINDOWS_CONF.unlink()

    rename_plist(Path("src-tauri/Info.plist"))

    lib = LIB.read_text()
    # Otherwise this app and upstream's would count as one running instance.
    lib = replace_exactly(lib, '"com.bilingify.readest"', f'"{APP_ID}"', 1)
    lib = replace_exactly(lib, '.title("Readest")', f'.title("{NAME}")', 2)
    LIB.write_text(lib)
    print(f"desktop identity: {NAME} ({APP_ID})")


if __name__ == "__main__":
    main()
