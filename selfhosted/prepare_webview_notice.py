#!/usr/bin/env python3
"""Harden upstream's WebView plugin before an Android build.

Two changes to a submodule we do not own. When it replaces an old system WebView
it now takes only a preinstalled provider or one signed by Google. And its
outdated-WebView warning links to third-party APK sites whose files this project
does not check: remove them.

Run from apps/readest-app. Fails loudly if the code no longer looks as expected,
so an upstream change cannot silently undo either.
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


# The certificate Google signs com.google.android.webview with. The beta, dev and
# canary certificates were not checked: a copy of those that is not preinstalled
# is used only if it carries this one, and otherwise the warning shows.
GOOGLE_WEBVIEW_CERT = "6faf3c4140407473400934d117815a21af1cfefc5c0bee61c858bc3d72ba6fe5"

TRUST_CHECK = """
    // Only a preinstalled provider, or one Google signed.
    private fun isTrustedProvider(context: Context, pkg: String): Boolean = try {
        val pm = context.packageManager
        val google = "@CERT@".chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        if (pm.getApplicationInfo(pkg, 0).flags and android.content.pm.ApplicationInfo.FLAG_SYSTEM != 0) {
            true
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.hasSigningCertificate(pkg, google, android.content.pm.PackageManager.CERT_INPUT_SHA256)
        } else {
            @Suppress("DEPRECATION")
            val signers = pm.getPackageInfo(pkg, android.content.pm.PackageManager.GET_SIGNATURES).signatures
            signers != null && signers.size == 1 && java.security.MessageDigest.getInstance("SHA-256")
                .digest(signers[0].toByteArray()).contentEquals(google)
        }
    } catch (_: Throwable) {
        false
    }

""".replace("@CERT@", GOOGLE_WEBVIEW_CERT)

TRUST_EDITS = [
    (
        "the candidate list",
        r"pkg to installedPackageMajor\(context, pkg\)",
        "pkg to if (isTrustedProvider(context, pkg)) installedPackageMajor(context, pkg) else -1",
    ),
    (
        "the version helper",
        r"(?=    private fun majorOf\()",
        TRUST_CHECK,
    ),
]


def main() -> None:
    text = SOURCE.read_text()
    for what, pattern, replacement in EDITS + TRUST_EDITS:
        text, count = re.subn(pattern, replacement, text, flags=re.S)
        if count != 1:
            sys.exit(f"expected {what} exactly once, found {count}")
    for name in UNUSED_IMPORTS:
        text = text.replace(f"import {name}\n", "")
    for word in ("apkmirror", "uptodown.com", "WEBVIEW_DOWNLOAD_LINKS"):
        if word.lower() in text.lower():
            sys.exit(f"{word} is still in the warning code")
    if "WebViewUpgrade.upgrade(" in text and "isTrustedProvider(context, pkg)" not in text:
        sys.exit("the upgrade source is not checked")
    SOURCE.write_text(text)
    print("WebView plugin hardened")


if __name__ == "__main__":
    main()
