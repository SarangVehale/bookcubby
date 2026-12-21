#!/usr/bin/env python3
"""Give a release build its own version. Run from apps/readest-app.

    set_version.py <release tag or X.Y.Z[-rc.N]>

bookcubby-X.Y.Z-rcN becomes X.Y.Z-rc.N, which sorts below X.Y.Z, so installed
candidates are offered the next one and then the stable release. Android needs a
number that only rises: X*1000000 + Y*10000 + Z*100 + N, with 99 for stable.
Anything that is not a version leaves the files alone.
"""

import json
import re
import sys
from pathlib import Path

PATTERN = re.compile(r"(?:bookcubby-)?(\d+)\.(\d+)\.(\d+)(?:-rc\.?(\d+))?")


def parse(text: str) -> tuple[str, int] | None:
    match = PATTERN.fullmatch(text)
    if not match:
        return None
    major, minor, patch = (int(p) for p in match.groups()[:3])
    candidate = match[4]
    version = f"{major}.{minor}.{patch}" + (f"-rc.{candidate}" if candidate else "")
    code = major * 1_000_000 + minor * 10_000 + patch * 100 + int(candidate or 99)
    return version, code


def edit(path: str, change) -> None:
    file = Path(path)
    data = json.loads(file.read_text(encoding="utf-8"))
    change(data)
    file.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    parsed = parse(sys.argv[1] if len(sys.argv) > 1 else "")
    if not parsed:
        return
    version, code = parsed
    edit("package.json", lambda d: d.update(version=version))
    edit(
        "src-tauri/tauri.conf.json",
        lambda d: d["bundle"].setdefault("android", {}).update(versionCode=code),
    )
    print(f"version {version}, Android version code {code}")


if __name__ == "__main__":
    main()
