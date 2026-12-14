# Frontend build artifacts in CI

The main CI workflow builds the frontend in the Web, Linux, macOS and Windows jobs. The frontend build is short in the recorded run, while each native job also needs Node dependencies for SDK and protocol checks. Vite selects `chrome105` for Windows and `safari15` for the other platforms. Debug builds also change minification and sourcemap output. These environment differences are part of the artifact identity.

On 2026-12-14, one GitHub Actions run reported frontend build steps of 8 seconds for Web, 11 seconds for Linux, 10 seconds for Windows and 46 seconds for macOS. A local build took 4.58 seconds and produced about 10 MiB in `dist`. These are individual observations. The artifact upload and download cost was not measured, and the platform jobs currently run concurrently. The available evidence did not establish that sharing build output would reduce end-to-end check time.

Before sharing frontend output between jobs, compare repeated full job durations, including the producer job, artifact transfer, consumer scheduling and any remaining dependency installation. Preserve platform and debug build variants. A shorter build step alone does not demonstrate a faster CI run.

Sources: [CI run 49145030354](https://github.com/TunneldeDev/Tunnelde/actions/runs/49145030354), [main CI workflow](../../../../.github/workflows/ci.yml), [Vite configuration](../../../../vite.config.ts).
