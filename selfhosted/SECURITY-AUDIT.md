# Security and compliance audit

Date: 6 December 2026. Scope: the Android sideload build (`store` profile, no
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

### Dependencies and secrets (every push)

Run by `.github/workflows/security.yml` and GitHub's own scanning:

- osv-scanner over `pnpm-lock.yaml` and the Rust lock files
- gitleaks over the whole history
- zizmor over the workflow files
- CodeQL
- Dependabot alerts and security updates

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

## Open

1. **Plain HTTP on Wi-Fi.** Without Tailscale, the hosting connection is not
   encrypted. The password and books can be read by someone on the same network.
   The screen says so and the Wi-Fi option is off by default. A hosting phone on
   Tailscale does not have this problem.
2. **No lockout on wrong passwords.** At 104 random bits, guessing is not
   practical. A lockout would still stop log noise and slow a determined attacker
   who obtains part of a code.
3. **A paired phone does not find its peer again after the peer's Wi-Fi address
   changes.** This is a reliability problem, not a security one. Using the pairing
   code again fixes it.
4. **Sharing a file into the app from an app that does not grant read access fails
   without a message.** Nothing unsafe happens.
5. **The placeholder application ID `org.example.bookcubby` and a throwaway signing
   key are in the sideload build.** A release needs the real ID and key before it is
   given to users, because the ID cannot change afterwards without losing updates.
6. **iOS** was only compile-checked and launched in a simulator.
7. **Rust licences** were not listed by a tool in this audit. Vulnerabilities in
   Rust crates are covered by osv-scanner.
