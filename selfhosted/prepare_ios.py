#!/usr/bin/env python3
"""Give an iOS build the fork's own identity. Run from apps/readest-app.

Edits the checkout in place (meant for CI), after `tauri ios init`. Upstream's
application id, Apple team and name in permission prompts must not ship in this
app. Internal Xcode target names stay as they are.
"""

import json
import re
from pathlib import Path

from prepare_desktop import APP_ID, NAME, rename_plist

UPSTREAM_ID = "com.bilingify.readest"
SOURCES = {".yml", ".pbxproj", ".entitlements", ".swift", ".plist", ".m"}


def main() -> None:
    files = [p for p in Path("src-tauri/gen/apple").rglob("*") if p.suffix in SOURCES]
    files = [p for p in files if p.is_file() and "build" not in p.parts]
    info = Path("src-tauri/Info-ios.plist")
    for path in [*files, info]:
        try:
            text = path.read_text()
        except UnicodeDecodeError:
            continue
        text = text.replace(UPSTREAM_ID, APP_ID)
        text = re.sub(r"(?m)^\s*DEVELOPMENT_TEAM[ :=].*\n", "", text)
        path.write_text(text)
        if path.suffix == ".plist":
            rename_plist(path)

    text = info.read_text()
    if "<key>CFBundleDisplayName</key>" not in text:
        head, tail = text.rsplit("</dict>", 1)
        entry = f"  <key>CFBundleDisplayName</key>\n    <string>{NAME}</string>\n  "
        info.write_text(f"{head}{entry}</dict>{tail}")

    conf_path = Path("src-tauri/tauri.conf.json")
    conf = json.loads(conf_path.read_text())
    conf["identifier"] = APP_ID
    conf["bundle"]["iOS"].pop("developmentTeam", None)
    conf_path.write_text(json.dumps(conf, indent=2) + "\n")
    print(f"ios identity: {NAME} ({APP_ID})")


if __name__ == "__main__":
    main()
