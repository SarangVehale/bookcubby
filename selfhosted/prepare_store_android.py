#!/usr/bin/env python3
"""Turn the generated Android project into the store variant.

Run after `tauri android init` and `git checkout .`. Removes the permissions a
store build must not ask for, and the sign-in redirect links that belong to
upstream Readest. Fails loudly if the manifest no longer looks as expected, so
an upstream change cannot silently bring any of them back.
"""

import re
import sys
from pathlib import Path

# Run with `python3 -I`, which leaves the script's folder off the path.
sys.path.append(str(Path(__file__).resolve().parent))
from google_oauth import redirect_scheme  # noqa: E402

MANIFEST = Path("src-tauri/gen/android/app/src/main/AndroidManifest.xml")

DROP_PERMISSIONS = [
    "android.permission.REQUEST_INSTALL_PACKAGES",  # in-app updater, off
    "android.permission.MANAGE_EXTERNAL_STORAGE",  # All Files Access, restricted on Play
    "com.android.vending.BILLING",  # nothing is sold
]
# Declared by a plugin library, so it needs an explicit merge-time removal.
REMOVE_ON_MERGE = [
    "com.ichi2.anki.permission.READ_WRITE_DATABASE",
    "android.permission.BATTERY_STATS",  # system-only: an app cannot hold it
]
DROP_FILTER_LABELS = ["oauth", "onedrive-oauth"]
UPSTREAM_DRIVE_SCHEME = (
    "com.googleusercontent.apps.209390247301-ctpmep68ppfa56r1b8tr35e4qi4p60kq"
)


def main() -> None:
    text = MANIFEST.read_text()
    for name in DROP_PERMISSIONS:
        text, count = re.subn(
            rf'[ \t]*<uses-permission android:name="{re.escape(name)}"\s*/>\n', "", text
        )
        if count != 1:
            sys.exit(f"expected exactly one declaration of {name}, found {count}")
    for label in DROP_FILTER_LABELS:
        text, count = re.subn(
            rf'[ \t]*<intent-filter android:label="{label}">.*?</intent-filter>\n',
            "",
            text,
            flags=re.S,
        )
        if count != 1:
            sys.exit(f"expected one intent filter labelled {label}, found {count}")

    # The Google Drive redirect: this app's own client, or none at all.
    drive_filter = r'[ \t]*<intent-filter android:label="gdrive-oauth">.*?</intent-filter>\n'
    matches = re.findall(drive_filter, text, flags=re.S)
    if len(matches) != 1 or UPSTREAM_DRIVE_SCHEME not in matches[0]:
        sys.exit("expected one gdrive-oauth intent filter with upstream's scheme")
    scheme = redirect_scheme()
    replacement = matches[0].replace(UPSTREAM_DRIVE_SCHEME, scheme) if scheme else ""
    text = text.replace(matches[0], replacement)

    if "xmlns:tools=" not in text:
        text = text.replace(
            "<manifest ", '<manifest xmlns:tools="http://schemas.android.com/tools" ', 1
        )
    removals = "".join(
        f'    <uses-permission android:name="{name}" tools:node="remove"/>\n'
        for name in REMOVE_ON_MERGE
    )
    text = text.replace("    <application", removals + "    <application", 1)
    MANIFEST.write_text(text)
    print("store manifest prepared")


if __name__ == "__main__":
    main()
