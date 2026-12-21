# Releasing BookCubby, and what to do when something goes wrong

## Before tagging

- [ ] On the commit to be tagged, Security checks, CodeQL and Penetration tests
      are green.
- [ ] No open Dependabot, code-scanning or secret-scanning alert.
- [ ] Every entry in `osv-scanner.toml` still has a reason that is true.
- [ ] Engines the scanners do not see: compare any bundled browser engine or
      native library with its newest security release.
- [ ] The version in `apps/readest-app/package.json` matches the tag.

## Release

1. Push `bookcubby-X.Y.Z-rcN`. Android and desktop builds run, sign in their own
   jobs, open a book in every package and publish a pre-release.
2. Install it on your own devices and use it for a day or two.
3. Push `bookcubby-X.Y.Z` on the same code. This one is announced to installed
   desktop apps.

Check a download: `sha256sum -c SHA256SUMS.txt --ignore-missing`, and
`gh attestation verify <file> --repo SarangVehale/bookcubby`.

## Keys

| Key | Secret | Signs |
| --- | --- | --- |
| Android release key | `ANDROID_KEY_*` | APK and Play bundle |
| Update key | `TAURI_SIGNING_PRIVATE_KEY*` | what installed desktop apps accept |

Keep an offline copy of both, with their passwords, in two places. Only the
`sign` jobs may name these secrets.

## A bad release

Tags cannot be moved. Delete the release's `latest.json` from the `updates`
release so that no more apps take it, then publish a higher version with the fix.
Apps do not go back to a lower version.

## A leaked or lost key

- **Update key leaked:** remove `latest.json`, make a new key, and ship one
  release signed with the **old** key that carries the new public key in
  `selfhosted/updater.pub`. Tell users to check downloads by hand.
- **Update key lost:** installed apps can no longer update themselves. Users
  install the next release by hand.
- **Android key leaked or lost:** Play has its own reset process for the upload
  key. Copies installed from GitHub cannot move to a new key without
  reinstalling, which removes the library unless it was backed up first.

## A vulnerability report

See `SECURITY.md`. Fix on a private branch, release, then publish the advisory.
