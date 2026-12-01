"""The Google sign-in redirect of this app's own OAuth client, if it has one.

NEXT_PUBLIC_GOOGLE_CLIENT_ID is the owner's client (see
selfhosted/store/GOOGLE_SIGN_IN.md). It is not a secret. Without it, Google
Drive sync stays hidden and no Google redirect is registered.
"""

import os
import re
import sys

SUFFIX = ".apps.googleusercontent.com"


def redirect_scheme() -> str | None:
    client_id = os.environ.get("NEXT_PUBLIC_GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        return None
    if not re.fullmatch(r"[0-9]+-[a-z0-9]+" + re.escape(SUFFIX), client_id):
        sys.exit("NEXT_PUBLIC_GOOGLE_CLIENT_ID is not a Google OAuth client id")
    if client_id.startswith("209390247301-"):
        sys.exit("that Google client belongs to upstream Readest")
    # Must match deriveReverseDnsRedirectScheme in the app.
    return "com.googleusercontent.apps." + client_id[: -len(SUFFIX)].lower()
