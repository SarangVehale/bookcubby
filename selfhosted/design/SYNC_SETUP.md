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

## Every device syncs with every device (the mesh)

Built. What it means, and what it does not:

- **Every device can host and sync at the same time.** A device that is serving
  keeps serving when it joins another. Its own copy is one more member of the
  pass.
- **A pass syncs with every reachable device of the same library**, one after
  the other, with this device's library as the meeting point: the device's own
  connection first, then each other paired device, each over the first address
  that answers. If something arrived, the device's own served copy is brought up
  to date again at the end, so the devices that sync with it get it too.
- **Data converges whenever the devices form a connected graph.** Two devices
  that cannot reach each other still converge through a third that both reach
  (tested with three replicas).
- **Pair once.** Each device puts a small file about itself into the
  `Readest/mesh/` folder of every device it syncs with, and reads the files
  there. A device that joins one device learns the rest through it, and is
  learned by them. A device only ever writes its own file. What a device says
  about itself is believed; what it says about a third device only adds a
  missing one and never changes an address or password already known.
- **A device learned through another waits for you.** It appears in the list as
  "Found through another device" with an Allow button. Until you allow it, no
  password and no book is sent to it, and it is never a fallback. This is what
  stops someone who only holds one device's password from adding a device of
  their own and receiving the others' passwords and your library. Allowing is one
  tap; choosing it with Use does the same.
- **Another library is never touched.** The server's library id must match
  before anything is sent, and a pass stops if this device joins another library
  while it runs. A device learned through another is only contacted on numeric
  VPN (Tailscale) addresses, never on a name, so a password is never offered to whatever holds an
  address on some other network. Devices entered by code keep the addresses the
  code carried.
- **Removing a device** keeps it off the list, even though other devices still
  mention it. To lock it out, make a new code on the device that hosts.
- **Several writers on one served copy.** Writing the shared index is
  conditional (`If-Match`) when the server is one of this app's own devices, and
  refused with 412 if it changed since it was read. The pass then runs that
  device once more. Tested against the real server: of four writers racing on
  one version, exactly one gets in.
- **A pass runs** when the library changes, every three minutes while the app is
  open on a library of paired devices, and when the app comes back to the front.
- **Books**: a device that does not have a book's file fetches it from whichever
  paired device does.

Tested on two real phones (an Android 10 phone and a newer Android phone, both
hosting, on one Wi-Fi network with Tailscale on only one of them):

- Pairing by `readest://pair` link filled in the code; Connect joined while
  still hosting.
- The second phone learned the first one by itself from its entry file and
  listed it as "Found through another device" with Allow, as designed.
- A book whose file only the second phone held was downloaded on the first
  phone from it (opened at page 1 of 758).
- Reading position moved from the first phone to the second (page 12 showed as
  2% on both).
- A book created on one phone appeared on the other; deleting it on the second
  removed it from the first and it stayed deleted; a book added on one phone
  while the other had Wi-Fi switched off reached it after Wi-Fi came back (and
  the app was brought to the front).
- With the foreground service, both phones answered the laptop's requests
  (over Wi-Fi, and over Tailscale on the one that had it on) after six minutes
  in the background with the screen off; the notification and the CPU wake lock
  were present on both.
- The service does not survive the app being stopped by the system: after a
  system or WebView update, a reboot or a force stop, the app has to be opened
  once before the phone serves again (hosting stays switched on). One phone's
  app was stopped by a WebView update during the test and came back when opened.
- After a sync pass each phone listed the other as synced.
- Android lets only one VPN run at a time. A phone that keeps another VPN on
  cannot also run Tailscale, and that VPN may block local addresses (it did on
  one phone for part of the test). Such a phone syncs over the local network
  only when its VPN lets that through.
- Not exercised on the phones: Tailscale between the two phones, and the
  six-hour limit of the foreground service on Android 15.

What was left out on purpose, so the above is not read as more than it is:

- **No per-device operation log.** Changes are reconciled by comparing each
  book's record and reading position (newest wins), as the sync engine always
  has. Two devices with badly wrong clocks can make "newest" wrong for a
  reading position.
- **No keys instead of passwords.** Each device still has one password, and
  entries in `Readest/mesh/` carry them. Anyone with one device's password can
  read the other devices' entries, and so reach them. That is no more than
  reading the library from that device, but it is writes to every copy. Keys
  and TLS are the next step.
- **Known gaps from the security review.** A device's entry stays on the servers
  it was written to after the device is removed, so removing is local: make a new
  code to lock a device out. HTTP redirects are followed by the platform's client,
  and an entry's size limit is checked after it is read. This device's own
  password is written only over a VPN, on this device, or where Wi-Fi hosting was
  allowed, and never to a WebDAV server that is not a device of this app.
- **Devices on a plain Wi-Fi network only** sync with the device their code
  named, not with devices learned through it, until Tailscale (or another VPN
  in 100.64.0.0/10) connects them.
- **Moving a device into a different library** moves its own served copy with it
  and drops its list of devices. Devices that had joined it must join again.
- **Phones serve in the background through an Android foreground service**
  (data sync) with a visible notification. Android 15 limits that to six hours
  in 24, after which it stops until the app is opened again. iPhone and iPad
  cannot host.

## What sits on top of the mesh

- **Sync health** (Your own devices): says in plain words what is wrong, per
  device, with the checklist that fixed the cases met in testing (another VPN on,
  app not reopened after an update, devices asleep).
- **Continue from another device**: opening a book also asks the other devices
  for its position and notes, and the hint names the device it came from.
- **Device details**: each device announces how many books it holds and their
  size, only when that changes.
- **Send to a device**: the selection bar's Devices button puts the books' files
  in the chosen device's copy and leaves a marker in `Readest/inbox/`; that device
  fetches them on its next pass. Up to 50 at a time; markers expire after a week.
- **Free space** (off by default): keeps the N most recently read books on the
  device. A file is removed only if a **different** device, reached just now, holds
  a file of the same size, has synced since the book last changed here, and the
  book is not open. This device's own served copy never counts. At most five per
  pass.
- **Trusted Wi-Fi per device**: a device found through another is otherwise
  contacted only over Tailscale. "Allow, also on Wi-Fi" lets this device also use
  that device's private-network addresses, but only while this device is on the
  same /24 range it was on when allowed. That is a range, not a network identity:
  a café or hotel that uses the same range (192.168.1.x is common) would receive
  the password in plain text. Use it only at home. Names (`.local`) and link-local
  addresses are never used.
- **Reading time and goals across devices**: each hosting device publishes its
  daily totals in `Readest/mesh/stats.<id>.json`; streaks, the heat map and a daily
  goal count all of them. Devices that cannot host (iPhone, iPad) neither publish
  nor appear.
- **Shared word list**: the vocabulary is merged between devices with the rules
  the account sync used (newest edit wins, sentences united, deletes drop older
  sentences), through `Readest/vocabulary.json` on each device's copy, written only
  over the version just read. At most five sentences per word travel.
- **Notes export and import** (menu → Advanced, and Notes in the selection bar):
  one Markdown file per book plus one JSON in a zip; importing adds only notes a
  book does not have.
- **Shelves and tags** sync with the library index (proved by a three-device
  test).
- **Android, window closed**: swiping the app out of recent apps keeps sharing while
  the notification shows; opening the app again starts a fresh process. Stop on the
  notification ends it.
- **Android, window closed**: swiping the app out of recent apps keeps sharing while
  the notification shows; opening the app again starts a fresh process. Stop on the
  notification ends it.
- **Windows**: while a computer is sharing, closing the window hides it to the tray
  (Open / Quit). macOS already keeps running with its window closed. On Linux the
  runtime offers no tray, so closing the window stops sharing.

- **Free Library** (menu → Free Library): 80 free books in 28 genres. No
  textbooks, and nothing with explicit scenes, since young readers use the app too
  (classics still deal with war, crime and death). Nearly all are public-domain books
  from Project Gutenberg's mirrors (ids checked against the mirrors, fallback between
  them, a lighter edition for the huge illustrated ones); 2 are given away by their
  authors, with the licence and size shown. No online catalogs are pre-suggested.
- **Automatic backups**: a daily zip to a folder the person chooses (computers and
  Android), the newest 3 to 30 kept, written under a temporary name and renamed only
  when complete; failure is reported once and retried next start. Not on iPhone,
  which cannot write to a chosen folder. On Android the files go through the
  folder access the picker grants, not through file paths.

Not built, on purpose: Shortcuts for iPhone (cannot be built or tested here), keys
instead of passwords and encrypted connections, and a per-device change log.

## Pairing by camera

The picture on a serving device is a `readest://pair?code=…` link. A phone camera
opens the app on Sync Setup with the code filled in. A link never connects by
itself: the person reads the screen and taps Join. The code is kept in memory
only, and the launch-link marker stores a digest, not the link. A scanner inside
the app was left out on purpose: Android's ready-made scanners depend on
Google's proprietary services, which F-Droid does not accept.

## Sync now

On Android, long-press the app icon and choose **Sync now**. Any other tool that
can open a link, such as an automation app, can open `readest://sync` to do the
same. The link carries no data. While a book is open the reader syncs that book
on its own, and the link has no extra effect.

## Ideas for later

- **Lending between readers** (opt-in): one person asks another for a book, and the
  owner chooses whether to share it. Never paid. To stay lawful it would have to be
  limited to books that may be passed on (public domain, open licences, one's own
  writing), and it would need blocking, reporting and parental control before young
  readers could use it. Not designed or built.
