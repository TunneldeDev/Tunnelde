---
name: tunnelde-verification
description: Choose and run Tunnelde checks for a diff, investigate failures, and record what native or external acceptance remains.
---

# Select verification and acceptance evidence

Use the [contract map](../tunnelde-development/references/contracts.md) to identify the affected contract first, then choose the relevant checks below. Inspect the command
sources when commands or platform prerequisites change. [Package scripts](../../../package.json),
[required CI](../../../.github/workflows/ci.yml),
[registered evidence runners](../../../scripts/contracts/development/runners.json)

## Prepare the environment

CI uses Node 24 and the pnpm version declared in `package.json`. In a fresh checkout, run
`pnpm install --frozen-lockfile`, which also runs the generation prepare hook. Use the Rust
toolchain and platform prerequisites from the relevant CI job when native checks apply.

Browser layout checks use Playwright Chromium. Install it with
`pnpm exec playwright install chromium` when its executable is missing. Linux CI uses
`pnpm exec playwright install --with-deps chromium` for the browser and system libraries.

## Run focused checks, then the delivery checks

| Changed behavior                                      | Focused verification                                                                                     | Additional delivery verification                                                                   |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Frontend behavior or state                            | `pnpm exec vitest run` with the owning test file or directory                                            | `pnpm check`, plus `pnpm build` when bundling or production entry points change                    |
| UI layout or controls                                 | Relevant component and browser layout tests                                                              | Wide/narrow panels, expanded/collapsed states, light/dark themes, and the affected native surface  |
| Documentation, development rules, or generated inputs | `pnpm generate`, `pnpm check:dev-rules`, `pnpm check:layout`, `pnpm docs:check`, and any enforcing tests | `pnpm check` and semantic review of both language sources and declared evidence                    |
| Application language catalogs or locale resolution    | `pnpm i18n:check` and the owning locale tests                                                            | Catalogs for every registered application locale, native messages where affected, and `pnpm check` |
| CI or acceptance scripts                              | `node --test` with the affected `.test.mjs` files                                                        | `pnpm test:ci` and `pnpm check`                                                                    |
| Rust services or native boundaries                    | `cargo test --locked --manifest-path src-tauri/Cargo.toml` with the owning test filter                   | Rust formatting, clippy, the relevant native suite, and `pnpm check`                               |
| Public APIs, schemas, or compatibility                | The contract's enforcing tests and real producer/consumer checks                                         | Applicable historical consumer tests and required CI contract steps                                |
| Release scripts or metadata                           | `node --test scripts/release/tests/*.test.mjs` and `pnpm version:check`                                  | `pnpm check:full` and affected package/upgrade acceptance                                          |

`pnpm check` runs development-rule, layout, documentation, repository-locale, and generated-file
checks, followed by type checking, ESLint, file-size checks, recursive CI/QA Node tests, and
frontend tests. It is the shared delivery check required by the repository instructions.

`pnpm check:full` adds version and application-translation checks, release Node tests,
preferences/profile generator consistency checks, and a production frontend build. Use it
when the affected areas require those checks or when reproducing the complete Web CI job.

For native code, use the existing CI commands as applicable.

```sh
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Select ignored tests and their prerequisites from the affected contract and CI step. Some
require SDK consumers, a selected helper build, an isolated credential store, or a live endpoint.
The registered runner describes which tests constitute declared rule evidence.

For debugger boundary changes, also check the feature-enabled adapter and production exclusion.
[Debugger contract](../../../docs/en-us/development/tooling/debugger.md)

```sh
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets --features debugger -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml --features debugger --lib debugger::
```

Use the debugger repository's setup procedure and isolated worktree for scenario integration.
Check feature and non-feature builds, authentication/generation handling, and exclusion from
the production bundle according to the debugger contract.

## Match acceptance to the execution environment

- For browser scenarios, record which production components, states, and layout assertions
  were exercised. Include the viewport, theme, and locale where they affect the result.
- For native window movement, follow the panel acceptance procedure. Capture the build
  identity, platform, scale factors, ownership, and move/drag trace IDs.
  [Panel acceptance](../../../docs/en-us/development/acceptance/native-panel-acceptance.md)
- For real SSH, FUSE, transfers, or helper continuity, use the affected domain's live-service
  procedure and record session/resource ownership and recovery results. Identify the fixture
  or real endpoint used in each run.
- For packaging or upgrades, follow the platform acceptance and release procedures. Preserve
  the installed build and artifact identities with the observed upgrade result.
  [Installer acceptance](../../../docs/en-us/development/acceptance/installer-acceptance.md),
  [Linux upgrade acceptance](../../../docs/en-us/development/acceptance/linux-upgrade-acceptance.md),
  [release operations](../../../docs/en-us/development/release/releases.md)

## Diagnose and report failures

Record the command, exit result, and failing assertion or missing prerequisite. Compare failures
with the changed paths and initial working state, fix in-scope defects, and rerun the relevant
checks. When attributing a failure to the baseline, retain the comparison evidence. Review any
tracked diff produced during verification before delivery.

For unavailable native, external, or manual acceptance, state the missing environment or
evidence and the remaining observable acceptance criterion. Report only checks actually run
as completed, and retain the distinction between browser, native simulation, and real-service
results required by the debugger and acceptance contracts.
