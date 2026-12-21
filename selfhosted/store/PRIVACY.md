# Privacy policy

Last updated 21 December 2026. Published by SarangVehale on GitHub; questions go to
<https://github.com/SarangVehale/bookcubby/issues>.

The app has no account system, and this build starts no usage analytics and is
built without a crash-reporting key.

**Your library.** Books, reading positions, highlights and notes stay on your
device. If you set up sync, they are sent to the place you choose: your own
WebDAV or S3 server, another of your devices running this app, or (where the
build offers it) your own Google Drive, in files only this app can see. The
publisher of this app does not receive them.

**Hosting on your device.** If you start hosting, this device accepts
connections from devices that have the setup code, over Tailscale or, only if
you allow it, your Wi-Fi network. Wi-Fi connections without Tailscale are not
encrypted. The server password is
stored in the app's settings on your device. Use an HTTPS address: a plain
http:// address sends your login and books unprotected.

**Nearby sharing.** "Nearby BookDrop" is on by default. While the app runs it
announces this device on your local network so that nearby devices can offer to
send you books. You can turn it off under Settings > Integrations.

**Features that contact other services.** Some optional reading features send
data to a third party when you use them, under that service's own policy. They
include translation, dictionary and Wikipedia lookups, online text-to-speech
voices, online book catalogues and web imports, reading-tracker integrations,
downloadable fonts and word
glossaries (some of these are downloaded from the original Readest project's
file servers). Text you select or have read aloud is sent to the
service that handles the request.

**Background hosting (Android).** When you switch on "Let other devices sync with this
one", a notification appears and the app keeps serving your library to your own
devices while it is in the background. It sends nothing anywhere else and can be
stopped from the notification.

**Between your own devices.** Devices of one library exchange, directly and only
with each other: the library, reading positions and notes, which books each holds,
reading time by day, the word list, and books you send from one to another. None
of it passes through any server of ours.

**Free Library.** Opening "Free Library" from the menu loads cover pictures from
Project Gutenberg's official mirrors (gutenberg.pglaf.org, aleph.pglaf.org), and a
book is downloaded from them when you tap Add. Some books come instead from where
their authors or publishers give them away (currently archive.org and the
publisher's file host focusmanifesto.s3.amazonaws.com); that site is contacted only
when you tap Add. Nothing is contacted if
you never open it, and nothing about you is sent beyond what any web request carries.

**Android cloud backup.** The Android app asks the system not to include its data
in your phone's cloud backup, because that data holds the passwords for your
devices. Use the app's own backups to keep a copy.

**Automatic backups.** If you turn them on, a backup zip (books, notes, progress,
settings without account credentials) is written to a folder you choose on this
device, once a day, and the oldest are removed. Nothing leaves the device.

**Checking for updates.** The Windows installer, macOS and Linux AppImage
versions ask GitHub whether a newer release exists, about once a day, and
download it from there if you agree or have switched on automatic installing.
GitHub sees what any download shows it, such as your network address. You can
turn the check off under Settings, Behavior, Update. Store installs are updated
by the store instead.

**Support link.** The menu's "Buy me a coffee" item opens the maintainer's Buy Me a
Coffee page in your browser, under that service's own policy. The app sends
nothing to it. The item is not shown in the Android, iPhone or iPad apps.

**Deletion.** Uninstalling removes the app's local data. Books on your own
server stay there until you delete them.
