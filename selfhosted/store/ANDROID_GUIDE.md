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

## 3. Signing key (decide before the first upload)

The GitHub releases are already signed with the BookCubby release key
(certificate SHA-256 `B3:6A:DB:17:…:BC:CB`). Give Play **that same key** as the
app signing key, so that a copy installed from Play and one installed from
GitHub can update each other.

- [ ] When you create the app, do not accept a Google-generated signing key.
      Choose the option to use your own key from a Java keystore. The Console
      shows how to export it with Google's PEPK tool.
- [ ] This cannot be changed later. With a Google-generated key, moving between
      the Play and GitHub copies means uninstalling, which deletes the library.
- [ ] Keep the key and its password backed up in two places, one of them not on
      this computer. The repository secrets `ANDROID_KEY_*` already hold it for
      builds.

## 4. Privacy policy

Already done: <https://sarangvehale.github.io/bookcubby/privacy.html>, set as
`STORE_PRIVACY_URL`.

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

## Text you can paste

**Foreground service, media playback:**
> BookCubby reads books aloud. While it is reading, a media playback service keeps
> the audio going with the screen off or with another app in front, and shows
> playback controls. If it is interrupted, reading aloud stops until the person
> starts it again.

**Foreground service, data sync:**
> The person can switch on "Let other devices sync with this one". The phone then
> serves their library to their own paired devices. The service runs only while
> that is switched on, shows a notification with a Stop button, and stops itself
> after six hours. If it is interrupted, their other devices cannot sync with this
> phone until the app is opened again.

Record the videos with notifications **allowed**, or the notification will not
appear.

**Data safety.** The publisher receives nothing: there is no account, analytics
or crash reporting. Google exempts data that goes to a third party only because
the person asked for it, after a clear disclosure, and data the developer never
receives. On that basis the answer is "no data collected or shared". Check the
current definitions in the Console, and read `PRIVACY.md` first: translation,
dictionary, online voices and catalogues contact outside services.

**Versions.** Play accepts each version code once. A tag gives its build the
code from `selfhosted/set_version.py` (0.12.21-rc6 is 122106, the stable 0.12.21
is 122199), so the stable release can follow its candidates.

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

## 9. Let GitHub upload new versions

Only after the first bundle has been uploaded by hand.

- [ ] In Google Cloud, create a service account and a JSON key, enable the
      "Google Play Android Developer API", and invite the account in Play
      Console under Users and permissions with release permission for this app.
- [ ] Save the JSON as the repository secret `PLAY_SERVICE_ACCOUNT`.
- [ ] A tag then uploads its bundle: candidates to closed testing (`alpha`),
      stable releases to `PLAY_TRACK` (default `alpha`; set `production` once
      Google grants access). Uploads stay drafts until you set the variable
      `PLAY_STATUS` to `completed`.

For the Microsoft Store, after it approves the first submission: create an Azure
AD application, add it to Partner Center with the Manager role, and save
`PARTNER_CENTER_TENANT_ID`, `PARTNER_CENTER_SELLER_ID`,
`PARTNER_CENTER_CLIENT_ID` and `PARTNER_CENTER_CLIENT_SECRET` as repository
secrets. Stable tags are then submitted automatically.

