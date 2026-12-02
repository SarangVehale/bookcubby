# Design: sync setup, Google Drive, and "this device is the server"

Status: implemented, after a three-reviewer design review. Not yet run on two
real devices.

## Problem

In the standalone build the only way to sync is Settings → Integrations →
Cloud Sync (last section) → WebDAV, which needs a server the reader already
runs. The one shortcut (library empty state) disappears with the first book.
Goal: sync is easy to find; the reader can sign in with Google or use one of
their own devices as the server; no data ever passes through a server run by
this project (it runs none).

## 1. One "Sync" screen

A `Set up sync` / `Sync` item in the library menu, and the empty-state link,
open one screen with these choices:

1. **Google Drive** (shown only when the build has its own OAuth client id).
2. **One of my devices**: "Host on this device" or "Join another device".
3. **My own server**: the existing WebDAV and S3 forms.

Everything below the choice reuses the existing file sync engine unchanged.

## 2. Google Drive

Already implemented upstream (`drive.file` scope, PKCE, tokens in the OS
keychain, no intermediate server). It is hidden in standalone builds because
the code falls back to upstream Readest's OAuth client id.

- Standalone builds get **no fallback id**. The row appears only when
  `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set at build time.
- The Android / desktop / iOS manifest scripts register the redirect scheme
  derived from that id, and nothing from upstream.
- The Google Cloud project and client are created by the app owner.
- Risk, to be told to the owner: the shipped approach is an iOS-type client
  with a custom-scheme redirect on every platform. Google's native-app guide
  says custom URI schemes are no longer supported on Android, and recommends
  "Desktop app" clients with loopback on desktop.

## 3. A device as the server

The host device runs a small WebDAV server. Every device, **including the
host**, is an ordinary WebDAV client of it (the host connects to 127.0.0.1).

### Server (Rust, `src-tauri/src/library_server/`)

- Methods: OPTIONS, PROPFIND (Depth 0 and 1 only), GET, HEAD, PUT, MKCOL,
  DELETE. Anything else: 405.
- PUT or MKCOL under a missing parent: 409. MKCOL on an existing path: 405.
  DELETE removes recursively; missing: 404.
- `Accept-Ranges` is never sent and `Range` is ignored, so a book downloads as
  one stream. The client also gained upstream's fix (readest#7640) for ranged
  downloads that reported success with pieces missing.
- Every write changes the ETag, even a same-size write within one clock tick.
- Storage: `<app data>/hosted-library/`. Uploads are staged in a sibling
  folder and renamed into place: the engine treats the first unknown file in a
  book folder as the book, so a partial file must never be listed. Cut-off
  uploads are discarded. Size cap: 4 GiB.
- Paths: percent-decoded once; no `.`, `..`, separators, NUL, `:`, symlinks or
  (on a Windows host) device names, trailing dots or spaces.

### Access control

- HTTP Basic on every request. User `bookcubby`; a 104-bit password from the
  system random generator. Compared in constant time. No `WWW-Authenticate`
  challenge, no CORS headers. With a password that long there is no
  rate limit, so wrong guesses cannot be used to block a real device.
- A bad `Host` header or path is 400, never 403: the client treats 403 as a
  failed login and aborts the whole sync.
- The `Host` header must be an IP address, `localhost`, `*.local` or
  `*.ts.net` (DNS rebinding).
- Connections arriving on mobile-data or virtual-machine interfaces are
  refused; outside Windows a Tailscale-range address must be on a tunnel
  interface.
- A connection is served only if both ends are on the same kind of network:
  loopback; or `100.64.0.0/10` (Tailscale); or, only with "Also allow this
  Wi-Fi network", a private network. The server listens on IPv4.
- `100.64.0.0/10` does not prove Tailscale: some carriers use it. The password
  is still required, and mobile-data interfaces are not offered to others.
- 64 connections at most; header and idle-body timeouts.
- "New code" changes the password, restarts the server and cuts open
  connections.

### Transport

Plain HTTP. Tailscale encrypts it. Ordinary Wi-Fi does not, which is why
Wi-Fi access is off until switched on, with that warning beside the switch.
TLS with a pinned certificate is future work.

### Pairing

The host shows a setup code as text and QR:
`BCPAIR1.` + base64url(JSON `{v:1, urls:[...], u, p}`). "Join another
device" takes the pasted code, probes each URL, saves the first that answers
into the normal WebDAV settings and turns sync on with book files enabled.
The code contains the password; the screen says to treat it as one.

If the device already syncs with another server, hosting or joining asks first.

### Joining must not delete anything

A device that connects to a different server records when it did
(`ignoreDeletionsBefore`). Deletions dated before that are applied in neither
direction: old deletions on the device remove nothing from the server, and old
deletions on the server do not remove the device's copies. This applies to any
change of WebDAV server or folder, not only pairing. Later deletions sync as
usual. It relies on the devices' clocks.

A "different library" is another address, folder or account, including one
reached by restoring a settings backup. Books set aside this way are also left
out of discovery and of the cleanup screen. Books held on the device stop
counting as backed up until the new server confirms them. Books that exist only
on the old server do not move; the confirmation counts them.

Two limits: a server replaced at the same address, folder and account is not
detected (that needs an identity stored on the server), so deletions dated after
the old cutoff can then apply across the two libraries; and switching between a Wi-Fi
and a VPN address of one host counts as a new library, which only errs toward
keeping books.

### Platforms

- Linux, Windows, macOS: host while the app is running. Hosting restarts with
  the app when left on.
- Android: host only while the app is open on screen (no foreground service in
  this version); the screen says so.
- iOS/iPadOS: join only. The system suspends background servers.
- Web: neither.

### What this does not do

- No discovery or relay: if the host is asleep or unreachable, clients keep
  their changes and sync later.
- It is not a backup. Losing the host loses only the server copy; each device
  keeps what it downloaded.
- The engine's existing race limits (no conditional writes) are unchanged.

## Not in this version

Using Google sign-in only to find the host (publishing its address in the
Drive app folder), TLS pinning, an Android foreground service, QR scanning
inside the app.

## Not done

- Not tried between two real devices, or with Tailscale.
- No test on Windows of replacing a file while it is being downloaded.
- A sandboxed Mac App Store build would need the
  `com.apple.security.network.server` entitlement.
- Hosting settings are not broadcast to other open windows.
- A sync with the old server that is still running during a switch can mark
  books as backed up when it finishes.

## Moving between your own devices

Every library carries an id, kept as `Readest/library-id.json` beside its index
on each server and mirrored in each device's settings. Connecting to a server
compares the two:

- **Same id:** the same library. Nothing is reset, so a device can move between
  addresses, or to another of the user's devices, freely.
- **Different id:** somebody else's library (or a replaced server): the earlier
  deletions are ignored in both directions, held books stop counting as backed
  up, and this device adopts the server's id.
- **No id:** an empty server. It is given this device's id and holds none of its
  books yet.

Joined devices are kept in a list (`libraryPeers`) with their addresses, so the
user can pick which one to sync with at any time. When the one in use cannot be
reached, the app moves to another listed device **holding the same library**,
at most once every five minutes; it never moves to a different library on its
own.

Reading position travels with each book's saved settings and follows the newest
device in both directions (covered by `library-server.live.test.ts`).

## Still to build: a true mesh

Today every device syncs with one server at a time, and a hosting device serves
a separate copy of the library. The full design is every device holding the
whole library and syncing directly with every device it can reach, with changes
carried as numbered per-device entries instead of clock comparisons, keys
instead of passwords, and the served library being the device's own. Sync
settings currently allow one WebDAV connection, and about twenty-five places
assume a fixed list of providers, so this is a larger change than the steps
above.

## Pairing by camera

The picture on a serving device is a `readest://pair?code=…` link. A phone camera
opens the app on Sync Setup with the code filled in. A link never connects by
itself: the person reads the screen and taps Join. The code is kept in memory
only, and the launch-link marker stores a digest, not the link. A scanner inside
the app was left out on purpose: Android's ready-made scanners depend on
Google's proprietary services, which F-Droid does not accept.
