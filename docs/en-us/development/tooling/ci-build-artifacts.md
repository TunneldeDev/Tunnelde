# Frontend build artifacts in CI

The main CI workflow builds the frontend once on Linux. Web owns the build when selected. For native-only changes the Linux Rust job builds it instead. Desktop tests use Tauri's development URL. Vite selects `chrome105` for Windows and `safari15` for the other platforms. Debug builds also change minification and sourcemap output. Release builds keep their target-specific bundles.

## Test selection

The [selector](../../../../scripts/ci/build/select-checks.mjs) compares the tested merge tree with its base. Drafts skip detailed checks. Ready PRs to `dev` use only Linux. UI changes run Web, native changes run Rust and the debugger, and shared contracts, mixed or unknown inputs run both. Linux also runs the portable OTA tests. The macOS summary reports that Linux compiled, but could not run, the Mach-O test harness. The Windows summary reports deferred validation when Windows tests are not selected.

Native sources read by Web tests and generators are grouped by the Rust module that owns the contract. The selector covers each shared directory in full, including new and nested files. Keep the module entry point in that directory alongside its submodules, and use the owning directory when adding a new shared contract. The canonical `assets/brand/` directory and Cargo and Tauri manifests at the crate root also select both suites.

A `dev` push checks repository hygiene and refreshes Linux caches only for relevant dependency or toolchain changes. Release PRs to `main`, new Beta preparations and manual CI runs start the complete Linux suites and Windows tests in parallel. Linux also cross-compiles both macOS targets and their Rust test harnesses, and compiles both native OTA tools. A failed, cancelled or missing suite blocks release validation. Linux cannot execute the macOS test harness. Actual GUI and OTA acceptance remains manual. Merging into `main` starts stable publication without a second CI matrix.

Linux cross-compiles the debugger-enabled macOS library test harness, and Windows compiles its native harness. Both cover native window and filesystem branches. The [platform filters](../../../../scripts/ci/build/run-platform-tests.mjs) select cases that depend on the host, such as real process collectors, file sharing, atomic replacement and storage locks. Keep portable protocol, parser and in-memory tests in the Linux suite. Windows runs isolated keyring tests. Release packaging runs native macOS signing and Keychain checks. Windows executes CLI tests for redirected I/O and socket behavior. Linux can compile the macOS CLI test harness but cannot execute it.

## Historical measurements

On 2026-12-14, one GitHub Actions run reported frontend build steps of 8 seconds for Web, 11 seconds for Linux, 10 seconds for Windows and 46 seconds for macOS. A local build took 4.58 seconds and produced about 10 MiB in `dist`. These are individual observations. The artifact upload and download cost was not measured, and the platform jobs currently run concurrently. The available evidence did not establish that sharing build output would reduce end-to-end check time.

Before sharing frontend output between jobs, compare repeated full job durations, including the producer job, artifact transfer, consumer scheduling and any remaining dependency installation. Preserve platform and debug build variants. A shorter build step alone does not demonstrate a faster CI run.

Sources: [CI run 49145030354](https://github.com/TunneldeDev/Tunnelde/actions/runs/49145030354), [main CI workflow](../../../../.github/workflows/ci.yml), [Vite configuration](../../../../vite.config.ts).
