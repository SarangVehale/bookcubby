# F-Droid: what is left

F-Droid builds apps itself, from public source, and accepts only free
software. Nothing has been submitted. Upstream Readest is not in the main
repository either: its request (fdroiddata merge request 35514) was closed. The
reason has not been established here; read it before starting.

## Checked

- The default `foss` Gradle flavor pulls in no Google billing or Play services
  libraries.
- The BOOX Maven repository is declared only when `-PpenFlavor=booxPen` is
  passed.
- Sentry is removed: the Rust `sentry` and `tauri-plugin-sentry` crates,
  `sentry-android`, `sentry-cocoa` and `@sentry/cli`. (The PostHog analytics
  library is still a dependency; standalone builds never start it.)
- The listing under `fastlane/metadata/android` is this app's own.
- Files with binary extensions committed to the repository and its submodules
  (outside tests): `packages/simplecc-wasm/dist/web/simplecc_wasm_bg.wasm`, and
  in the Tauri fork submodule `vswhere.exe` and a template
  `gradle-wrapper.jar`. This was a check by file extension, not of contents.

## To do

- [ ] Decide how F-Droid builds are signed. APKs released on GitHub carry this
      project's release key, so a build signed with F-Droid's key cannot update
      them. Either F-Droid ships the developer-signed APK through reproducible
      builds, or people reinstall.

- [ ] Choose the final name and application id.
- [ ] Deal with the committed binaries above (rebuild the WebAssembly from
      source; remove the others in the recipe).
- [ ] Deal with prebuilt binaries that `pnpm install` downloads. They include
      native build tools (Next's SWC, Rollup, Tailwind, lightningcss, sharp,
      the Tauri CLI) and WebAssembly or native modules, some of which ship in
      the app (for example pdf.js, jieba, harfbuzz and the Turso database).
      F-Droid expects these to be built from source or replaced. This is the
      largest task and its feasibility has not been established.
- [ ] Write a recipe (pnpm, Node, Rust, Android NDK, Tauri CLI, submodules,
      the environment variables of the `store` profile, `appId` override and
      `prepare_store_android.py`) and make it pass `fdroid build` locally.
- [ ] Tag releases.
- [ ] Open the merge request on fdroiddata (the account owner does this).
      Upstream's own request (35514) was closed while labelled
      "waiting-on-response"; its comments have not been read.

A faster interim route: publish signed APKs as GitHub releases, which users can
follow with an updater such as Obtainium.
