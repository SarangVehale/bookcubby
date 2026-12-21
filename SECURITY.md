# Security Policy

BookCubby is a fork of [Readest](https://github.com/readest/readest). Report
problems with BookCubby here, not to the Readest project, unless you have checked
that the problem is in Readest itself.

## Reporting a vulnerability

Report privately; please do not open a public issue:

<https://github.com/SarangVehale/bookcubby/security/advisories/new>

Include the affected platform and version, steps to reproduce, and what an
attacker gains. This is a one-person project: expect an answer within a week or
two, and a fix in the next release. Only the latest release is supported.

## What the app protects

Books, reading positions and notes; the passwords and setup codes that let a
person's devices reach each other; and any account the person adds themselves.

## Surfaces and what guards them

| Surface | Guard |
| --- | --- |
| Book files from anywhere | Rendered in a sandboxed frame; markup is sanitised |
| Device-to-device library server | Off until switched on; long random password compared in constant time; only loopback, VPN and (if allowed) private networks; mobile data refused; paths and `Host` headers checked |
| Setup codes and `readest://pair` links | A link only fills in the form; joining needs a tap |
| Free Library | A fixed list in the app; nothing is fetched until the screen is opened |
| Catalogs, feeds and web pages the reader adds | Treated as untrusted content; no catalog is suggested |
| Dependencies and workflows | Locked versions; actions pinned to commits; scheduled scans for known vulnerabilities, leaked secrets and unsafe workflows |

## Known limits

- **The device-to-device server speaks plain HTTP.** A VPN such as Tailscale
  encrypts it. With "Also allow this Wi-Fi network", anyone able to watch that
  network can read the password and the books. Use that switch only on a network
  you control.
- **One password per device.** Anyone who has it can also reach the devices it
  knows about. "New code" locks a lost device out.
- **A setup code contains the password.** Treat it like one.
- **A saved Wi-Fi address can belong to another machine** on a different
  network. A paired device that tries it sends the password to that machine.
  Use a VPN, or leave the Wi-Fi switch off.
- **Windows and macOS packages are not signed** with a paid identity, so users
  are asked to get past a system warning. Check the download first.
- **Other apps on an Android phone can connect to the media playback service**,
  which lets them list recently read titles and control read-aloud.
- **The app is not a parental control.** It ships without explicit content, but
  the browser, feed and catalog features can reach anything on the web.

## Out of scope

Weaknesses of the operating system, of a device someone else already controls,
and of services the reader connects the app to.

## Fixed issues

- Builds without the fix of 5 December 2026: opening a book could load pictures
  or sound from the internet, telling that server when the book was opened and
  from which address. Book pages now load pictures and sound only from the book
  and the device, unless book scripts are turned on. Builds from 6 December 2026
  also block stylesheets and fonts that a book asks for from the internet, again
  unless book scripts are turned on.

- Builds without the fix of 5 December 2026 (Android): any installed app could connect to the
  media service used by Android Auto and read the library's titles, authors and
  covers. Only the system, this app and preinstalled media clients can now.

- Builds without the fix of 5 December 2026: restoring a crafted backup could change the
  address of a configured server (sync, KOReader sync, S3 and others) while
  keeping this device's saved login, which the next request then sent to the
  new address. A backup now moves a server only when it brings that server's
  own login. Entries that point outside a book's folder are ignored.

- Backups made before 5 December 2026 with "Include account credentials" unticked, including automatic
  backups, still held the sync server's username and password, custom request headers and the app PIN's
  hash. Delete old copies of such backups, and change the server password if one may have been shared.
