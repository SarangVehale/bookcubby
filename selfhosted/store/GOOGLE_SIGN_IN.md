# Turning on "Sign in with Google" (Google Drive sync)

With this on, a reader signs in with Google and the library is kept in **their
own** Drive. The app can only see files it created (`drive.file`). Nothing goes
through a server of yours.

The app needs **your** Google client. Without one, Google Drive stays hidden.
You create it once. A client id is not a secret.

## Read this first: a risk you are accepting

The app signs in the way upstream Readest does: one **iOS-type** client on
every platform, returning to the app through a custom link. Google's
[native app guide](https://developers.google.com/identity/protocols/oauth2/native-app)
says custom links "are no longer supported" on Android, and says each platform
should use its own client type (it recommends a "Desktop app" client for
computers). This works for upstream today, but Google can refuse or end it.
If that happens, Android needs Google's Play-services sign-in (not allowed in
an F-Droid build) and desktop needs a "Desktop app" client; neither is built.

Do not promise Google sign-in in a store listing until you have signed in
successfully from a release build on a real phone.

## Steps (about 20 minutes)

1. Go to <https://console.cloud.google.com/> with the Google account that will
   own the app. Create a project.
2. **APIs & Services > Library**: enable **Google Drive API**.
3. **Google Auth Platform** (the consent screen): audience **External**. Enter
   the app name, your support email, and your privacy policy link.
4. Under **Data access**, add only
   `https://www.googleapis.com/auth/drive.file`. Check that the console lists
   it as non-sensitive.
5. **Clients > Create client > iOS**. Bundle ID: your final application id
   (the same value as `STORE_APP_ID`).
6. Copy the client id. It ends in `.apps.googleusercontent.com`.
7. In your GitHub repository: **Settings > Secrets and variables > Actions >
   Variables > New repository variable**, name `GOOGLE_CLIENT_ID`.
8. Run the builds again. "Google Drive" now appears under Sync Setup.

## Before real users

- While the project's publishing status is **Testing**, only the test users you
  list can sign in, and Google's
  [documentation](https://developers.google.com/identity/protocols/oauth2#expiration)
  says their sign-in **expires after 7 days**. Press **Publish app** before
  releasing, then sign in again on your devices.
- The console may ask for brand verification (your domain and privacy policy)
  before it shows your app's name and logo. Follow what the console asks.
- Add Google Drive to your privacy policy and to Play's Data safety answers.

## Check it works

On a release build: Sync Setup > Google Drive > Connect, finish in the browser,
and confirm the app comes back by itself. Import a book, then connect a second
device with the same Google account and confirm it appears.
