#!/usr/bin/env python3
"""Write the manifest the desktop apps check for updates.

    update_manifest.py <folder of packages> <download base URL> <version>

The folder holds each update file next to its .sig. All platforms must be
there: a manifest missing one would leave those people behind without a word.
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

# file ending -> the platforms that install it
PLATFORMS = {
    "-setup.exe": ["windows-x86_64"],
    ".app.tar.gz": ["darwin-aarch64", "darwin-x86_64"],
    ".AppImage": ["linux-x86_64"],
}


def manifest(folder: Path, base: str, version: str) -> dict:
    platforms = {}
    for ending, names in PLATFORMS.items():
        found = sorted(folder.glob(f"*{ending}"))
        if len(found) != 1:
            sys.exit(f"expected one {ending} file, found {len(found)}")
        signature = Path(f"{found[0]}.sig").read_text().strip()
        for name in names:
            platforms[name] = {
                "url": f"{base}/{found[0].name}",
                "signature": signature,
            }
    return {
        "version": version,
        "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    }


if __name__ == "__main__":
    folder, base, version = sys.argv[1:4]
    print(json.dumps(manifest(Path(folder), base.rstrip("/"), version), indent=2))
