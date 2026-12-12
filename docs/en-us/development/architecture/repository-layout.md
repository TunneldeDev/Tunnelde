# Repository responsibility groups

[简体中文](../../../zh-cn/development/architecture/repository-layout.md)

Group first-party files by the responsibility that owns their changes. Keep a cohesive single-file module when it already has one owner. Create subdirectories when several modules share a distinct responsibility. The development README and working-agreements paths remain the primary navigation and policy entry points.

## Documentation and automation

Both development locales use `architecture/`, `automation/`, `acceptance/`, `release/` and `tooling/`. Plugin contracts use `runtime/`, `editor/`, `files/`, `hosts/`, `workspace/`, `services/` and `storage/`. Update relative links, translated evidence links and rule bindings together when moving a document.

CI scripts use `scripts/ci/{development,docs,repository,dependencies,contracts,linux,build}/`. Keep each Node test beside its checked script. Acceptance scenarios keep their runners, assertions and supporting modules together under `scripts/qa/`. Release planning, publication and metadata remain together under `scripts/release/`, with their existing test entry point.

`pnpm test:ci` invokes `scripts/ci/development/run-node-tests.mjs` for `scripts/ci` and `scripts/qa`. The runner and development-rule evidence validator share recursive discovery from `node-tests.mjs`. Discovery sorts and deduplicates regular `.test.mjs` files, traverses nested directories and excludes symlinks. An empty selection and a nested failing test fail the runner. Named evidence must be among the discovered files and declared as an active test. Explicit release Node-test targets retain their existing selection semantics.

## Source and test ownership

Frontend tests mirror the production owner's directory under `tests/{app,components,debugger,features,lib,store}/`. Tests for feature runtime adapters belong with that feature even when their former location was `tests/lib`. Multi-file suites keep their support helpers alongside their tests. Shared setup and stylesheet readers live in `tests/support/`.

Frontend plugin helpers separate runtime, editor, files, hosts, workspace and services. Panel helpers separate native transport, local layout, presentation, view state and read models. Session helpers separate connections, drag ownership, lifecycle and workspace actions. Stores separate files, hosts, monitor, preferences, session, UI and workspace state. Settings group appearance, keyboard, network, profiles, storage, updates, known-host views and runtime integration. Feature and shell styles live with their owner, while global theme tokens, base styles, corners and stylesheet composition stay under `src/styles/`.

The executable [migration map](../../../../scripts/ci/repository/layout.json) records every old and new path, explicit test owners, historical fixture hashes and justified exceptions. `pnpm check:layout` rejects retired flat paths, misplaced groups, missing migrated files, test-owner drift, broken local Markdown links and changed historical fixture bytes. Update this contract with an intentional ownership change. Required Web CI runs this gate and `pnpm test:ci`. `pnpm check` includes the layout gate, documentation check, development-rule validation and Node tests.

<a id="rule-repository-responsibility-grouping"></a>

> !rule-id `repository-responsibility-grouping`
>
> Enforce responsibility groups, source-mirrored frontend tests, preserved historical fixtures and recursive blocking Node-test execution.
>
> - !check [layout-gate](../../../../scripts/ci/repository/check-layout.mjs)
>
> - !check [ci-tests](../../../../scripts/ci/repository/check-layout.test.mjs)
>   - !case `layout accepts responsibility groups, nested modules and justified entry points`
>   - !case `layout rejects retired flat paths, misplaced modules and missing migrated files`
>   - !case `layout requires tests to mirror their source owners and preserves historical fixtures`
>   - !case `the real repository layout contract and its exception justifications pass`
>   - !case `local documentation links follow moved owners while fenced examples and external links remain valid`
> - !check [ci-tests](../../../../scripts/ci/development/node-tests.test.mjs)
>   - !case `recursive discovery and evidence selection share deterministic nested test membership`
>   - !case `a nested failing Node test propagates through the actual CI runner`
>   - !case `the recursive runner rejects an empty test selection`
> - !check [ci-tests](../../../../scripts/ci/development/check-dev-rules.test.mjs)
>   - !case `recursive evidence accepts discovered nested tests and rejects undiscovered paths`
>
> !manual-reason CI cannot infer semantic responsibility or the cohesion of a single-file exception from paths alone.
>
> !manual-acceptance Review the migration map and changed dependency boundaries, verifying that each group shares an owner and that root, tooling and vendor exceptions have concrete reasons.

## First-party audit and exceptions

| Area                                                                  | Ownership decision                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app`, `src/components`, `src/features`                           | App startup composes lifecycle owners. Window and plugin bridges have separate groups. Existing feature components, data, models and runtime groups retain their domain ownership. Small about, welcome, connect, history and output modules remain cohesive.                                                                                                                     |
| `src/lib`                                                             | API wrappers, extension contracts and runtime, files, editor recovery, events, fonts, hosts, keyboard, layout, monitor, preferences, search, tasks and updates already have domain owners. Panel, plugin and session mixtures are grouped further. Single-file brand and diagnostics modules remain valid.                                                                        |
| `src/store`, `src/styles`, `src/debugger`, `src/i18n`                 | Mixed stores and styles follow the owners above. Single-file storage, updates, quick-access and background-task panel stores remain cohesive. Debugger adapters and locale initialization retain their existing boundaries.                                                                                                                                                       |
| `src-tauri/src`                                                       | Automation, commands, services, storage, database, diagnostics, editor, logs, mounts, network, platform, plugins, preview, settings, SSH and vault modules already group domain logic and subordinate tests. Crate wiring and cohesive single-file domains remain at their existing level. Rust module names and transport ownership continue to follow their existing contracts. |
| `scripts/contracts`, `scripts/release`, `scripts/qa`, `scripts/brand` | Generators retain a composition entry point and domain directories. Release and acceptance tools keep their established cohesive scenarios. Canonical brand generation remains together.                                                                                                                                                                                          |
| Root configuration and repository entry points                        | Package-manager, bundler, TypeScript, ESLint and native tooling consume their conventional configuration paths. Licensing, contribution, security and repository navigation retain their conventional entry points.                                                                                                                                                               |
| `assets`, `src-tauri/vendor`, `tests/fixtures`                        | Canonical packaged assets and pinned upstream sources keep their integrity checks. Historical compatibility consumers and syntax-provider fixtures keep their paths and bytes. First-party TypeScript fixture helpers may follow renamed private imports.                                                                                                                         |

Optional editor-tooling configuration, including extension recommendations, may use the conventional `.vscode/` directory. New cohesive nested modules within the responsibility groups are accepted without enumerating each file.

Review the semantic owner of a new module and its test when changing the map. Automated checks validate the declared paths, source relationships, fixture bytes and CI execution. Domain behavior remains covered by the existing feature, contract, release and native tests.
