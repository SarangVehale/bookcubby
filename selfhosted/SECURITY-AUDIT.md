# Security and compliance audit

Date: 6 to 7 December 2026. Scope: the Android sideload build (`store` profile, no
login or server built in) and the source it was built from.

This is a record of what was checked and what was found. It is not a
certification. Findings that remain are listed under "Open".

## What was tested

### Host server, tested live (VAPT)

The built-in WebDAV server runs on a phone that is hosting. It was probed from
another machine on the same Wi-Fi.

| Test | Result |
| --- | --- |
| Any request without a login (GET, PUT, DELETE, MKCOL, PROPFIND, OPTIONS) | 401, no data |
| 40 wrong passwords in a row, empty password, common defaults | 401 each; there is no lockout (see Open) |
| Path traversal with a login: `..`, `%2e%2e`, `..%2f`, `%5c`, double encoding, NUL, backslash, drive letters, device names | 400 or 404, nothing read or written outside the library |
| Host header set to another name | 400 (DNS rebinding guard) |
| Header injection (`%0d%0a`) and a 9000-character path | 400 |
| COPY, MOVE, TRACE, POST | 405 |
| PUT with `..` in the path, PUT without a parent folder | 400, 409; nothing written |

Reading the code agrees with the results: the password check is constant time,
paths are split into safe segments, symlinks are refused, and the password is 104
random bits from the system generator.

### Features, tested on two phones

Both phones had a fresh install of the sideload build.

| Feature | Result |
| --- | --- |
| Pairing, then books and reading progress both ways (phone to phone) | Works. The hosting phone picks up changes by itself every 20 seconds while its hosting screen is open (checked on the final build: a book added on the LG appeared on the Moto without Check now). Its health line still said no device was paired; it should read paired. |
| Backup (credentials box left off) | Works. The zip holds the library, books, notes, statistics and settings. It has no password or pairing code. The sync server address is in it. |
| Restore from that zip | Works: 0 books added, 4 updated, no duplicates. |
| Free Library (built-in public domain list) | Works: a book was added with its cover. |
| OPDS: add a catalog, browse, download | Works against Project Gutenberg. One request returned 504 from the server; the app showed the error and a Reload button. |
| Open a book from another app ("Open with") | Works. |
| Share a book into the app | From the phone's Files app on the release-signed build the book opens, and sharing it twice leaves one library entry. A share is delivered to the page twice (once by the activity and once by the plugin); identical deliveries are taken once (unit-tested; the single library entry does not show this, because identical files are merged anyway). A share with no read access shows a "Failed to import book(s)" message. |

On the release-signed build (arm64, one phone), Open with, a backup with the
credentials box off and a Free Library download were also checked. Restore,
OPDS, hosting and pairing have only been checked on earlier builds.

### Dependencies and secrets (every push)

Run by `.github/workflows/security.yml` and GitHub's own scanning:

- osv-scanner over `pnpm-lock.yaml` and the Rust lock files
- gitleaks over the whole history
- zizmor over the workflow files
- CodeQL
- Dependabot alerts and security updates
- A licence check over the Rust crates: it fails when a crate offers no licence
  that is compatible with AGPL-3.0, and lists crates with no licence field

All were green on the commit this audit was written against.

### Licences

931 production JavaScript packages were listed with `pnpm licenses`. Nearly all are
MIT, Apache-2.0, ISC or BSD. Items looked at by hand:

- `@img/sharp-libvips-linux-x64` (LGPL-3.0-or-later): used by the web server's image
  tool, not packaged in the Android app.
- `jszip` (MIT or GPL-3.0-or-later): used under MIT.
- `khroma` (licence field empty in the package metadata): its repository's LICENSE
  file is MIT.

The app itself is AGPL-3.0, which all of the above are compatible with.

### Android permissions

The sideload build asks for: internet, Wi-Fi and network state, Wi-Fi multicast
(device discovery), notifications, foreground service (media playback and data
sync), read and write external storage (older Android only), vibrate, wake lock
and biometric. It does not ask for All Files Access, install packages, billing,
camera, microphone, location, contacts or accounts.

`BATTERY_STATS` appeared in the merged manifest. It is a system-only permission
that an app cannot hold, and nothing in the app uses it. It is now removed at merge
time for store, sideload and F-Droid builds.

### Data flows

- Books, notes and progress go only between the user's own devices, or to a server
  the user names. There is no BookCubby or Readest server in this build.
- No account, analytics or crash reporting is built in. Readest's own services
  (account, cloud, premium, DeepL, Readest Voice) are hidden in this build.
- Optional features reach third parties only when the user turns them on. Examples:
  online dictionaries, text to speech voices, OPDS catalogs and Google Drive where
  a client ID is set. See `selfhosted/store/PRIVACY.md`.

## Assessment of the desktop builds and release pipeline, 21 and 22 December 2026

Run by the project itself. It is not an independent penetration test or a
certification.

### Found and fixed

| Finding | Fix | Evidence |
| --- | --- | --- |
| The update key and the Android key were readable by every build script of every dependency | Builds hold no key; separate `sign` jobs run no third-party build code | Signed in the new jobs; installed Linux and Windows apps accepted an update signed this way (Update test) |
| A device without the password could hold all 64 sharing connections | 16 per device, and a refused request closes its connection | Penetration tests |
| Release tags could be moved or deleted; any third-party Action could run | Tag rulesets; Actions limited to a list and pinned to commits | Repository settings |
| The Linux build's lock file was never scanned, and it shipped an old Chromium | Linux uses the system's web engine, so that lock file is no longer shipped | Security checks; package tests; a run on an Arch laptop |

### Sharing server, attacked in CI

`selfhosted/pentest_library_server.py`: requests without a login, wrong logins,
path traversal in thirteen forms, symlinks, `Host` rebinding, unused methods,
overlong and smuggled requests, Wi-Fi off and on, a flood of 80 connections,
password guessing, and 5000 randomly damaged requests per run. It passed. The
Windows firewall prompt and hosting after a restart were not tested.

### ATT&CK mapping of the new surfaces

| Technique | Where | Control | Left over |
| --- | --- | --- | --- |
| T1195 Supply chain compromise | dependencies, CI, updates | locked versions, scans, pinned Actions, keyless builds, signed updates, build attestations | a malicious dependency can still alter a build before it is signed |
| T1557 Adversary in the middle | sharing over Wi-Fi | Wi-Fi off by default, warning, VPN | plain HTTP; a saved LAN address can be another machine on another network |
| T1110 Brute force | sharing login | 104-bit password, lockout | none known |
| T1499 Endpoint denial of service | sharing server | per-device and total connection limits | several devices together can still fill them |
| T1547 Boot or logon autostart | "Keep sharing" | off by default, a visible switch | with Wi-Fi also allowed, it serves on any private network the computer joins |
| T1204 User execution | unsigned installers | checksums, attestations, warning beforehand | no paid code-signing identity |

### Open

1. **Fixed during this assessment:** Linux builds bundled Chromium 151, months
   behind Chrome's security releases, and their lock file had 40 known
   advisories. They now use the system's WebKitGTK, like upstream before it.
   The `.deb` takes it from the distribution; the AppImage packs the version of
   the machine that built it, so it is only as fresh as the latest release.
2. Plain HTTP on Wi-Fi, as above. Closing it needs a login that does not send the
   password, or TLS with a pinned certificate.
3. Book file parsers are not fuzzed.
4. macOS packages from the new signing job have not been built and tried.

## Changes on 21 December 2026

- The sharing server turns an address away for a minute after 10 wrong passwords
  in a row (unit-tested and tried against a running server). This replaces the
  "no lockout" finding.
- BookCubby builds no longer run scripts inside books, and the setting is gone.
- On Android the setup code is copied as sensitive content.
- Connecting with a setup code shows the server's address and asks first, and
  old-WebView handling is stricter.

## Open

1. **Plain HTTP on Wi-Fi.** Without Tailscale, the hosting connection is not
   encrypted. The password and books can be read by someone on the same network.
   The screen says so and the Wi-Fi option is off by default. A hosting phone on
   Tailscale does not have this problem.
2. **A paired phone does not find its peer again after the peer's Wi-Fi address
   changes.** This is a reliability problem, not a security one. Using the pairing
   code again fixes it.
3. **Sharing from an app that gives no read access.** The import fails and the
   app says so. The message names the file by the last part of its address, which
   for some apps is a number and not the file name. Nothing unsafe happens.
4. **Release signing.** The application ID is now `io.github.sarangvehale.bookcubby` and
   builds are signed with a release key kept outside the repository and in the
   repository's secrets. Whoever holds that key controls updates, and losing it means
   users have to reinstall. Keep an offline copy. Builds before this change used the
   placeholder ID `org.example.bookcubby` and a throwaway key; they cannot be updated
   in place.
5. **Self-signed certificates.** New OPDS catalogs used to be added with certificate
   checks switched off. They now check certificates unless the person turns the
   option on. Servers saved before this change keep their old setting so that a
   working setup is not cut off; the same "on unless turned off" rule still applies
   to KOSync, BookOrbit and Audiobookshelf servers saved without the option.
6. **iOS** was only compile-checked and launched in a simulator.
7. **Rust licences** are now checked in CI (see above). This audit has no local
   listing of them. Vulnerabilities in Rust crates are covered by osv-scanner.

## Decision, 22 December 2026

Closing the plain-HTTP-on-Wi-Fi gap (TLS with a pinned certificate in the setup
code) is a later feature, not part of 0.12.21. Until then sharing stays off by
default, the screen warns, and Tailscale is the encrypted route.
