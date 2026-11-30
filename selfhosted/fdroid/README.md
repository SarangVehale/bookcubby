# F-Droid: what is left

F-Droid builds apps itself, from public source, and accepts only free
software. Nothing has been submitted. Upstream Readest is not in the main
repository either: its request (fdroiddata merge request 35514) was closed. The
reason has not been established here; read it before starting.

## Checked

- The default `foss` Gradle flavor pulls in no Google billing or Play services
  libraries.
- No prebuilt application libraries are committed to this repository (the
  submodules have not been audited).

## To do

- [ ] Choose the final name and application id.
- [ ] Finish removing Sentry. The store build now leaves out the Android SDK
      (`-PnoSentry`). The Rust `sentry` crate and `tauri-plugin-sentry`, which
      injects the web SDK, are still compiled in. No key is configured, so they
      send nothing, but a reviewer will question them.
- [ ] Remove the BOOX Maven repository declaration used only by the optional
      `booxPen` flavor.
- [ ] Audit the submodules and npm/Cargo dependencies for prebuilt binaries.
      F-Droid does not accept binaries fetched during the build, which affects
      several JavaScript build tools. This is likely the largest task.
- [ ] Write a recipe (pnpm, Node, Rust, Android NDK, Tauri CLI, submodules,
      the environment variables of the `store` profile, `appId` override and
      `prepare_store_android.py`) and make it pass `fdroid build` locally.
- [ ] Tag releases, and add listing files under `fastlane/metadata/android`
      (the ones there now are upstream's).
- [ ] Open the merge request on fdroiddata (the account owner does this).

A faster interim route: publish signed APKs as GitHub releases, which users can
follow with an updater such as Obtainium.
