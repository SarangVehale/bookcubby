# Releasing the store build

Build: Actions > "Self-hosted build (Android)" with `profile=store`, or
`gh workflow run selfhosted-build.yml -f profile=store`. Without signing secrets
the build uses a throwaway key and must not be published.
The `store-bundle` artifact has `store.aab` (Google Play), `store.apk`
(direct install) and the final permission list.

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
| Privacy policy URL | repo variable `STORE_PRIVACY_URL` | The completed, hosted policy. A tagged release refuses without it |

## Only the account owner can do these

- Declare the media-playback foreground service in Play Console and justify
  it (it is used by read-aloud). The build targets SDK 36.
- Create the store developer account (Google Play charges a one-time fee and
  verifies identity; newly created personal accounts must also run a closed
  test before production. Check the current rules in Play Console).
- Opt in to Play App Signing; the key used here becomes the upload key.
  Back up the key first.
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
- (Also upstream) A device holding a file deletion removes that book's server
  folder whenever a sync lists it. If another device is adding the book back and
  has uploaded the file but not yet the updated library list, that upload can be
  removed. The adding device keeps its local copy.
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
- F-Droid: see `../fdroid/README.md`.
- Apple: see "Apple platforms" in the top-level README.
- Windows and Linux builds have not been attempted.
