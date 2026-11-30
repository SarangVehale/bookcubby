#!/usr/bin/env bash
# One-time: create your Android signing key and load every secret the
# selfhosted-build workflow needs into THIS repository's GitHub secrets.
# Run it yourself - it handles your WebDAV login and signing key.
#
#   ./scripts/setup-secrets.sh OWNER/REPO
#
# The signing key stays on this machine too (back it up): every APK must be
# signed with the same key or Android refuses to install it over the old one.
# Losing it only costs a reinstall - your books resync from the server.
set -euo pipefail

REPO="${1:?usage: setup-secrets.sh OWNER/REPO}"
KEYDIR="$HOME/.local/share/readest-selfhosted"
KEYFILE="$KEYDIR/release.p12"
ALIAS=readest

vis="$(gh api "repos/$REPO" --jq .visibility)"
[ "$vis" = "private" ] || { echo "ERROR: $REPO is $vis. The APK embeds your WebDAV login; use a private repo."; exit 1; }

mkdir -p "$KEYDIR"; chmod 700 "$KEYDIR"
if [ -e "$KEYFILE" ]; then
    echo "==> Reusing existing signing key $KEYFILE"
    KEYPASS="$(cat "$KEYDIR/password")"
else
    echo "==> Generating a signing key (RSA 4096, ~27 years)"
    KEYPASS="$(openssl rand -base64 24 | tr -d '/+=\n')"
    TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
    openssl req -x509 -newkey rsa:4096 -sha256 -days 10000 -nodes \
        -subj "/CN=Readest self-hosted/" -keyout "$TMP/k.pem" -out "$TMP/c.pem" 2>/dev/null
    openssl pkcs12 -export -inkey "$TMP/k.pem" -in "$TMP/c.pem" -name "$ALIAS" \
        -passout "pass:$KEYPASS" -out "$KEYFILE"
    umask 077; printf '%s' "$KEYPASS" > "$KEYDIR/password"
    chmod 600 "$KEYFILE" "$KEYDIR/password"
fi

echo "==> Your WebDAV server details (from scripts/14-readest-webdav.sh output)"
WURL="${WEBDAV_URL:-}"; WUSER="${WEBDAV_USERNAME:-}"; WPASS="${WEBDAV_PASSWORD:-}"
[ -n "$WURL" ]  || read -r -p "WebDAV URL (e.g. https://dav.example.com/): " WURL
[ -n "$WUSER" ] || read -r -p "WebDAV username: " WUSER
[ -n "$WPASS" ] || { read -r -s -p "WebDAV password: " WPASS; echo; }
case "$WURL" in https://*) ;; *) echo "ERROR: URL must start with https:// (iOS/Android refuse plain http)."; exit 1;; esac

set_secret() { printf '%s' "$2" | gh secret set "$1" --repo "$REPO" >/dev/null && echo "  set $1"; }
set_secret WEBDAV_URL "$WURL"
set_secret WEBDAV_USERNAME "$WUSER"
set_secret WEBDAV_PASSWORD "$WPASS"
set_secret ANDROID_KEY_ALIAS "$ALIAS"
set_secret ANDROID_KEY_PASSWORD "$KEYPASS"
base64 -w0 "$KEYFILE" | gh secret set ANDROID_KEY_BASE64 --repo "$REPO" >/dev/null && echo "  set ANDROID_KEY_BASE64"
unset WPASS KEYPASS
echo "==> Done. Build: gh workflow run selfhosted-build.yml --repo $REPO"
