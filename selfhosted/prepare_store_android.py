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

MANIFEST = Path("src-tauri/gen/android/app/src/main/AndroidManifest.xml")

DROP_PERMISSIONS = [
    "android.permission.REQUEST_INSTALL_PACKAGES",  # in-app updater, off
    "android.permission.MANAGE_EXTERNAL_STORAGE",  # All Files Access, restricted on Play
    "com.android.vending.BILLING",  # nothing is sold
]
# Declared by a plugin library, so it needs an explicit merge-time removal.
REMOVE_ON_MERGE = ["com.ichi2.anki.permission.READ_WRITE_DATABASE"]
DROP_FILTER_LABELS = ["oauth", "gdrive-oauth", "onedrive-oauth"]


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
