# Google Play: your steps

Checked against Google's help pages on 1 December 2026. Policies change; the
Play Console is the authority. `DEPLOY.md` explains the builds and lists the
app's known gaps.

## 1. Decide (nothing can be uploaded before this)

- [ ] **Application id**, for example `io.github.yourname.bookcubby`. It can
      **never** change after the first upload.
- [ ] **Name.** Search Google Play and your country's trademark register. It
      must not use "Readest" as the title or icon.
- [ ] **Paid features.** This build unlocks features upstream sells. The AGPL
      allows it; decide whether you want to.

Set repository variables `STORE_APP_ID` and `STORE_APP_NAME` (and update
`fastlane/metadata/android/en-US/`).

## 2. Developer account

([Google's page](https://support.google.com/googleplay/android-developer/answer/6112435))

- [ ] Register at <https://play.google.com/console>. One-time fee of US$25; you
      must be at least 18. Google may ask for government ID and a card in your
      legal name.
- [ ] For a personal account, verify an Android device with the Play Console
      mobile app.

Reports in 2026 say Google is also starting to require developer verification
for apps installed outside Play in some countries. The reports disagree on
dates; read the current notice in the Console, especially if you will offer a
direct APK.

## 3. Signing key (do this carefully)

This is your **upload key**. Create it yourself on your own computer; do not
paste its password into a chat or commit the file.

```bash
keytool -genkeypair -v -keystore bookcubby-upload.jks -alias upload \
  -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 bookcubby-upload.jks > key.b64
```

- [ ] Back up `bookcubby-upload.jks` and its password in two places.
- [ ] Add repository secrets `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (the
      store and key password must be the same) and `ANDROID_KEY_BASE64` (the
      contents of `key.b64`). Then delete `key.b64`.

## 4. Privacy policy

- [ ] Fill in publisher, contact and date in `PRIVACY.md`.
- [ ] Publish it at a public web address (GitHub Pages is enough).
- [ ] Set the repository variable `STORE_PRIVACY_URL`.

## 5. Build

```bash
gh workflow run selfhosted-build.yml -f profile=store
```

- [ ] Download the `store-bundle` artifact. It must **not** contain a file
      called `TEST-SIGNED`.
- [ ] Install `store.apk` on a real phone. Import a book, read it, try
      read-aloud with the screen off, and set up sync. Store builds have had
      less device testing than your personal build.

The build targets Android 16 (API 36), which
[Play requires](https://support.google.com/googleplay/android-developer/answer/11926878)
for new apps and updates since 31 August 2026.

## 6. Create the app in Play Console

- [ ] Create app: free, and "App" (not game).
- [ ] Opt in to Play App Signing. Upload `store.aab`.
- [ ] Store listing: text is in `fastlane/metadata/android/en-US/`; icon
      `play-icon-512.png`; graphic `play-feature-1024x500.png`; add
      screenshots showing only books you may show.
- [ ] **App content**:
  - Privacy policy link.
  - Ads: none.
  - Data safety: answer from what the app does, including the optional
    third-party features listed in `PRIVACY.md`. Your publisher account
    receives no data; some features send text or files to services the reader
    chooses.
  - Content rating questionnaire and target audience.
  - [Foreground service declaration](https://support.google.com/googleplay/android-developer/answer/13392821):
    two types. **Media playback**, used for read-aloud. **Data sync**, used
    only while the person has switched on "Let other devices sync with this
    one": it keeps the built-in library server running so their other devices
    can sync with the phone, shows a notification with a Stop button, and holds
    the CPU awake while it runs (released after six hours, and when stopped).
    Google asks for a description, what happens if it is interrupted (the other
    devices cannot sync with this phone until the app is opened again), and a
    **demo video** for each type: for read-aloud, audio continuing with the
    screen off; for data sync, switching hosting on, leaving the app, and the
    notification staying. Android 15 limits a data-sync service to six hours in
    24; the app stops it cleanly at the limit and hosting resumes when the app
    is next opened.

## 7. Closed test (usually the slowest part)

For personal accounts created after 13 November 2023,
[Google requires](https://support.google.com/googleplay/android-developer/answer/14151465)
a closed test with **at least 12 testers opted in for 14 days in a row**.

- [ ] Create a closed testing track and add testers by email.
- [ ] Ask them to opt in **and keep the app installed**. A tester who leaves
      and rejoins starts again.
- [ ] Collect feedback and ship at least one update from it.
- [ ] Apply for production access from the Dashboard. Google says review
      usually takes seven days or less.

## 8. After release

- Keep the source for every released version public (AGPL).
- Tag releases. The tagged workflow creates a draft GitHub release with the APK,
  AAB and checksums.
- Raise the version before each upload.
