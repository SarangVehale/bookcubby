#!/usr/bin/env python3
"""Remove the download links from the outdated-WebView warning.

The warning comes from upstream's plugin submodule and links to third-party APK
sites whose files this project does not check. Run from apps/readest-app before
an Android build. Fails loudly if the code no longer looks as expected, so an
upstream change cannot silently bring the links back.
"""

import re
import sys
from pathlib import Path

SOURCE = Path(
    "src-tauri/plugins/tauri-plugin-webview-upgrade/android/src/main/java/"
    "com/readest/webview_upgrade/WebViewUpgradeInitializer.kt"
)

# (what it is, pattern, replacement)
EDITS = [
    (
        "the link list",
        r"        private val WEBVIEW_DOWNLOAD_LINKS = listOf\(\n.*?\n        \)\n",
        "",
    ),
    (
        "the linked text",
        r"                // Append download hyperlinks .*?\n"
        r"(?=                val dialog = AlertDialog\.Builder)",
        "",
    ),
    ("the dialog message", r"\.setMessage\(text\)", ".setMessage(message)"),
    (
        "the link handler",
        r"\n                dialog\.findViewById<TextView>\(android\.R\.id\.message\)"
        r"\?\.movementMethod =\n                    LinkMovementMethod\.getInstance\(\)",
        "",
    ),
    ("the dialog variable", r"val dialog = (?=AlertDialog\.Builder)", ""),
]
UNUSED_IMPORTS = [
    "android.content.Intent",
    "android.net.Uri",
    "android.text.SpannableString",
    "android.text.Spanned",
    "android.text.method.LinkMovementMethod",
    "android.text.style.ClickableSpan",
    "android.view.View",
    "android.widget.TextView",
]


def main() -> None:
    text = SOURCE.read_text()
    for what, pattern, replacement in EDITS:
        text, count = re.subn(pattern, replacement, text, flags=re.S)
        if count != 1:
            sys.exit(f"expected {what} exactly once, found {count}")
    for name in UNUSED_IMPORTS:
        text = text.replace(f"import {name}\n", "")
    for word in ("apkmirror", "uptodown.com", "WEBVIEW_DOWNLOAD_LINKS"):
        if word.lower() in text.lower():
            sys.exit(f"{word} is still in the warning code")
    SOURCE.write_text(text)
    print("WebView warning links removed")


if __name__ == "__main__":
    main()
