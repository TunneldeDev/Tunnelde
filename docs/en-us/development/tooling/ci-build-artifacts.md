# Frontend build artifacts in CI

The main CI workflow builds the frontend once on Linux. Web owns the build when selected. For native-only changes the Linux Rust job builds it instead. Desktop tests use Tauri's development URL. Vite selects `chrome105` for Windows and `safari15` for the other platforms. Debug builds also change minification and sourcemap output. Release builds keep their target-specific bundles.

## Test selection

Linux runs the full default Rust suite, CLI contracts and debugger tests. On pull requests, macOS and Windows jobs run for native sources, embedded resources, fixtures and relevant CI tooling. Frontend-only changes still run the Linux integration checks. Pushes to `dev` and `main` and manual runs select all platforms.

Each desktop host compiles one library test binary with the debugger enabled, including the native window and filesystem branches. The [platform filters](../../../../scripts/ci/build/run-platform-tests.mjs) select cases that depend on the host, such as real process collectors, file sharing, atomic replacement and storage locks. Keep portable protocol, parser and in-memory tests in the Linux suite. Run isolated keyring tests separately and signing checks on macOS. The CLI tests build both binaries with default features and exercise redirected I/O and socket behavior.

## Historical measurements

On 2026-12-14, one GitHub Actions run reported frontend build steps of 8 seconds for Web, 11 seconds for Linux, 10 seconds for Windows and 46 seconds for macOS. A local build took 4.58 seconds and produced about 10 MiB in `dist`. These are individual observations. The artifact upload and download cost was not measured, and the platform jobs currently run concurrently. The available evidence did not establish that sharing build output would reduce end-to-end check time.

Before sharing frontend output between jobs, compare repeated full job durations, including the producer job, artifact transfer, consumer scheduling and any remaining dependency installation. Preserve platform and debug build variants. A shorter build step alone does not demonstrate a faster CI run.

Sources: [CI run 49145030354](https://github.com/TunneldeDev/Tunnelde/actions/runs/49145030354), [main CI workflow](../../../../.github/workflows/ci.yml), [Vite configuration](../../../../vite.config.ts).
