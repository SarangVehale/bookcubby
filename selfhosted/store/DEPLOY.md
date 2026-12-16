# Releasing the store build

Step-by-step guides: [Google Play](ANDROID_GUIDE.md), [Apple](APPLE_GUIDE.md),
[Google sign-in](GOOGLE_SIGN_IN.md). F-Droid: [status](../fdroid/README.md).

Build: Actions > "Self-hosted build (Android)" with `profile=store`, or
`gh workflow run selfhosted-build.yml -f profile=store`. Without signing secrets
the build uses a throwaway key and must not be published.
The `store-bundle` artifact has `store.aab` (Google Play), `store.apk`
(direct install) and the final permission list.

## Release names

Tags follow the Linux kernel: `bookcubby-0.12.21-rc1`, `-rc2` and so on, then
`bookcubby-0.12.21` for the stable release. A fix to a stable release raises the
third number. The `bookcubby-` prefix keeps them apart from upstream's `v` tags.
The version inside the app stays numeric (0.12.21).

## Direct downloads from GitHub

Create a tag, set the `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` and
`ANDROID_KEY_BASE64` secrets, then run the workflow on that tag. It leaves a
**draft** release with the APK, AAB and checksums for you to publish. Keep the
key: updates must be signed with the same one.

## Decide before the first upload

| Item | Where | Note |
|---|---|---|
| Application id | repo variable `STORE_APP_ID` | **Can never change once published** |
| App name | repo variable `STORE_APP_NAME` and `fastlane/metadata/android/en-US/` | Check it is free and not a trademark. Must not look like "Readest" |
| Source URL | automatic; override with `STORE_SOURCE_URL` | AGPL: users must be able to get the source of the version they have. Defaults to the built commit |
| Icon | `icon.svg` / `icon.png` | Replace if you want your own design |
| Google sign-in | repo variable `GOOGLE_CLIENT_ID` | Optional; see [GOOGLE_SIGN_IN.md](GOOGLE_SIGN_IN.md). Empty keeps Google Drive hidden |
| Privacy policy URL | repo variable `STORE_PRIVACY_URL` | The completed, hosted policy. A tagged release refuses without it |

## Only the account owner can do these

- Declare the media-playback foreground service in Play Console and justify
  it (it is used by read-aloud). The build targets SDK 36.
- Create the store developer account (Google Play charges a one-time fee and
  verifies identity; newly created personal accounts must also run a closed
  test before production. Check the current rules in Play Console).
- Give Play App Signing the existing release key, so Play and GitHub installs
  can update each other ([how](ANDROID_GUIDE.md)). Back up the key first.
- Fill in Data safety, content rating, target audience and ads declarations.
  Answer from what the app does, including the third-party features in
  `PRIVACY.md`.
- Host `PRIVACY.md` at a public URL after completing it.
- Review the two phone screenshots in `fastlane/metadata/android/en-US/images/`
  (sample public-domain titles with generated covers) and add more if you like,
  showing only books you may show. The 512px icon and 1024x500 graphic are there.

## Name

"Readest" cannot be used as the title or icon: the Readest project already
publishes under it on Google Play, Apple's App Store and Flathub, and the AGPL
licenses the code, not the name. Saying "based on Readest" is fine. Stores also
reject near-copies of an existing app, so the listing should say what differs.

## Known gaps

- Sync decides between a deletion and a later re-add by comparing the clocks of
  the devices involved (as upstream does). With a badly wrong clock, a deletion
  can win over a book added back on another device; that device keeps its local
  copy, but the server copy can be removed.
- A device holding a file deletion removes that book's server folder when a sync
  lists it. A book added back elsewhere is protected only in part. The deleting
  device re-reads the library list just before removing. The adding device
  checks its upload as it finishes, and re-sends a book whose whole folder it
  later finds gone. Library-list writes are not conditional, so a removal can
  still win a race; the adding device keeps its local copy.
- That later repair needs "Upload Book Files" on, two-way sync, and a run that
  lists the server's folders (after the library list changes, or after the app
  restarts). If the folder has been recreated without the book file (for example
  by a reading-progress upload, even from the adding device itself), if a repair
  was itself interrupted, or if the cover alone failed, use Full Sync on the
  device that has the book.
- None of the above has been tested on iCloud, where files can arrive out of
  order: a removal may go unprevented, and the repair may act on a folder that
  has not arrived yet and upload older reading data. Only WebDAV has been tried
  on real devices.
- Copied annotation links and some exports still point at upstream's `readest://`
  scheme or website.
- The unlocked features include ones upstream sells. The AGPL permits that;
  decide whether you are comfortable distributing it.
- UI text is renamed at run time. Text drawn by native code, exported files and
  the quote-card artwork may still say "Readest".
- Some optional downloads (Word Lens glossaries, some CJK fonts) still come
  from upstream's file servers. Host your own copies before relying on them.
- "Import from folder" and moving the data folder are off, because they need
  All Files Access.
- Hosting a library on a device has been tested against the app's own sync
  code on one computer, not between two real devices or over Tailscale. See
  `../design/SYNC_SETUP.md`.
- F-Droid: see `../fdroid/README.md`.
- Apple: see "Apple platforms" in the top-level README.
- Desktop packages (`desktop-build.yml`) are unsigned test builds. Only the
  Linux AppImage has been run, on one Arch machine. The Windows and macOS
  packages have never been started. The macOS `Info.plist` still names
  upstream's iCloud container and file types.
- Previews made by earlier builds carry no mark, so they still sync as
  deletions, and any such deletion already on a server stays. Import the book
  again to bring it back.
- Upstream does not publish the iOS app's `Readest_iOS/Info.plist`. The compile
  check writes a bare stand-in; an iOS release needs a real one (document
  types, URL schemes, usage descriptions, locales).
- `nix/` is upstream's packaging, not maintained or tested here; its dependency
  hashes are stale.
