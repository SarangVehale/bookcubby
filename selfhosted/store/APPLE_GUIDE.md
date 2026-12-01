# Apple App Store (iPhone, iPad, Mac): your steps

Checked against Apple's developer pages on 1 December 2026. This is not legal
advice.

## 0. Settle the license first. Do not pay before this.

Readest's code is licensed under the AGPL, and its copyright belongs to its
authors, not to you. App Store terms add restrictions on users that GPL-family
licenses are widely held not to allow. Apple removed VLC in 2011 after one of
its developers complained on
[that ground](https://www.computerworld.com/article/1347653/gplv2-blocks-vlc-from-apple-s-app-store.html)
(a GPLv2 case; the AGPL has a similar rule).

Upstream can publish Readest because a copyright holder may grant extra
permission. **You cannot grant it for their code.** Before doing anything else:

- [ ] Ask upstream (Bilingify, through the Readest project) for **written**
      permission to distribute your fork through Apple's stores. Ask whether it
      covers every contributor's code.
- [ ] Without it, treat App Store release as not available. If the question
      matters to you, ask a lawyer.

A draft you can send:

> Hello. I maintain BookCubby, an AGPL fork of Readest
> (https://github.com/SarangVehale/bookcubby). I would like to publish it on
> Apple's App Store under its own name. Would the Readest copyright holders
> grant an additional permission under AGPL section 7 allowing distribution
> under Apple's terms, and can you grant it for contributors' code as well? I
> will keep the source public. Thank you.

## 1. Enroll ([Apple's page](https://developer.apple.com/programs/enroll/))

- [ ] Apple Developer Program: US$99 a year (varies by region).
- [ ] As an individual: an Apple Account with two-factor authentication, your
      legal name, and an address that is not a P.O. box.
- [ ] In App Store Connect, declare your **EU trader status**
      ([required](https://developer.apple.com/news/?id=einwn76m), even if you
      do not sell in the EU). If you declare yourself a trader, contact details
      are shown publicly in the EU.

## 2. What the project still needs (development work, not done)

Uploads must be built with
[Xcode 26 or later and the iOS 26 SDK](https://developer.apple.com/news/upcoming-requirements/).
GitHub's Mac runners can build; testing needs a real iPhone or iPad.

- [ ] A real `Readest_iOS/Info.plist` (upstream does not publish it): document
      types, URL links, permission descriptions, languages. The compile check
      uses a bare stand-in.
- [ ] `Info-ios.plist` and the desktop configuration still register upstream's
      Google sign-in link; replace it with your own client's or remove it.
- [ ] Your bundle id and team in the iOS and macOS configuration; remove
      upstream's iCloud container, app group, associated domains, Sign in with
      Apple and purchase entitlements.
- [ ] Signing and upload steps in a workflow.
- [ ] An app icon and launch screen for iOS (check the generated ones).
- [ ] macOS: App Sandbox entitlements. Hosting a library on a Mac also needs
      `com.apple.security.network.server`.
- [ ] A privacy manifest that covers the app and every library in it.
- [ ] A run through every screen on a device. The iOS app has **only been
      compiled for the simulator** and never started.

On iPhone and iPad a device can join a library but cannot host one.

## 3. App Store Connect (after 0 and 2)

- [ ] Create the app record, upload a build, test it with TestFlight.
- [ ] App Privacy answers matching `PRIVACY.md`.
- [ ] Export compliance: the app uses encryption (HTTPS and standard
      cryptography for sync). Answer the questions as Apple words them; apps
      using only standard encryption usually qualify for an exemption, but
      confirm it for your answers.
- [ ] Screenshots for the iPhone and iPad sizes Apple lists, description,
      age rating, support link.
- [ ] In the review notes, explain how to try sync (a reviewer has no second
      device): importing and reading work without it.

## Mac without the App Store

A Mac app can also be offered as a download. That avoids the App Store terms,
but it still needs the paid account for a Developer ID signature and
notarization. Today's `.dmg` is unsigned and has never been run.
