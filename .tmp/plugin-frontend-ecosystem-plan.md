# Plugin frontend extensibility — implementation record

**Status:** implementation and automated checks complete; native visual acceptance remains outstanding.
**Updated:** 2026-12-08

## Objective

Expand trusted plugin UI authoring so maintainers can install ordinary npm UI/build dependencies, write JSX/TypeScript and bundle them into the host supported ESM+CSS resources, while preserving host-owned view lifetimes and bounding resource usage. This is not a new sandbox: trusted plugin JavaScript still executes in the host WebView realm and can use its granted native bridge.

## Scope and constraints

- Host app: Shadow DOM for standalone component views, opt-in isolation for provider component views, per-view declared CSS, theme-token inheritance, bounded plugin assets and visible local-install size feedback.
- Maintained SDK repo: `TunneldeDev/Tunnelde-plugin-sdk` `examples/trusted-ui` gets TypeScript/JSX + Vite + Shoelace Web Components demo. React remains host-provided/external; third-party packages can be bundled where they do not require unresolved runtime bare imports or a second React runtime.
- Resource limits: 32 MiB captured UI assets per frontend; 128 MiB aggregate captured frontend snapshots in one host runtime; at most 16 frontend owners. Archive/package traversal retains its separate 64 MiB and 2,000-entry/depth bounds. These are bounded-resource controls, not a download-size target or JS sandbox.
- No native Vue/Svelte renderer, WASM UI, arbitrary HTML document loading, or permissions/security-model change in this delivery.
- Shadow DOM isolates CSS selectors/inherited presentation boundaries; it does not isolate JavaScript, document access, native authority, network, or DOM APIs. Portals created under `document.body` remain outside the Shadow Root.

## Decisions

1. Component views without a provider default to Shadow DOM. Provider component views stay in light DOM by default because their layout/integration may rely on host-owned ancestors, slots and CSS; declare `isolation: "shadow"` to opt in. `isolation: "none"` explicitly retains light DOM.
2. CSS files listed in a component view `styles` are package-validated and loaded only in that view Shadow Root. Host theme CSS custom properties inherit across the boundary.
3. The maintained template is in the independently versioned SDK repo, not the Hub moved placeholder; host and SDK changes therefore live in separate checkouts.
4. Keep React external: the app does not yet provide a general bare-module resolver. Non-React libraries such as Shoelace can be bundled; React component packages must not silently embed a second React copy.

## Task tracker

- [x] Create this tracked-in-workspace implementation record.
- [x] Add manifest validation for view isolation and declared relative CSS resources.
- [x] Portal React-rendered component trees into Shadow DOM without losing host React context/lifecycle; preserve provider-compatible light DOM defaults.
- [x] Inject view CSS only into its corresponding shadow root; inherit host presentation tokens.
- [x] Raise limits to 32 MiB per plugin / 128 MiB aggregate / 16 owners; retain independent 64 MiB package traversal bound.
- [x] Include frontend byte totals for local folder and archive install previews, localize size/over-limit feedback, and disable over-limit install.
- [x] Align English/Chinese plugin guidance and UI surface catalogs.
- [x] Add the SDK trusted-ui TypeScript/Vite/Shoelace example, generated ESM/CSS, bundle validation/size reporting, and wire it into SDK verification.
- [x] Add behavior/contract tests for shadow mounting, styles, manifest path validation (including rejecting scoped CSS on light-DOM/provider views), byte quotas, and both local preview source types.
- [x] Tighten manifest validation so a declared stylesheet cannot silently be ignored by a light-DOM view; provider CSS requires explicit Shadow DOM.
- [x] Make the Shoelace example use a real `sl-input` event listener and standard button click handler; rebuild and re-run SDK verification.
- [x] Rebase host implementation onto latest fetched `origin/dev` (`553e1f2`, managed view refresh); SDK base `origin/main` was current.
- [x] Run full host `pnpm check`, `pnpm check:dev-rules`, 12 Rust `frontend_` tests plus 2 focused folder/archive inspection tests, and SDK `npm run verify`.
- [x] Prepare a separately identifiable macOS dev app using a temporary Tauri config (`dev.tunnelde.uiacceptance`) and a separate data directory; verify the window title and isolated empty plugin registry.
- [x] Use the actual dev app local picker to load a staged SDK package containing only the manifest and built ESM/CSS resources; native preview showed the correct example/version, trusted-code notice, 0.11 MiB size and 32 MiB limit.
- [ ] After explicit user confirmation, install and run the example in the isolated dev app; check wide/narrow view, light/dark theme, typography, focus/keyboard, component interaction and CSS leakage/portals. Current native window is correctly identified and remains on the install preview. The plugin is not installed.

## Acceptance and evidence

Automated evidence:

- Host checks: TypeScript, repository locales, dev-rule inventory, ESLint (0 errors; two existing warnings in `declarativeSecretDrafts.tsx`), file-size gate, and CI script tests all passed. Two default-parallel `pnpm check`/`pnpm test` runs each hit one different timeout-style UI test failure (first `WindowForwardingConfirmationScope`, then `PluginViewPage`); each file passed alone, and full `pnpm exec vitest run --maxWorkers=4` passed all 421 files / 3,279 tests. This is the stronger stable full-suite result. jsdom/xterm emitted non-fatal canvas `Not implemented` diagnostics.
- `pnpm check:dev-rules`: passed within `pnpm check` and again after tightening the CSS/isolation contract; changed English/Chinese source-section digests refreshed and reviewed.
- SDK `npm run verify` after the interaction fix: passed; 211 passing, 9 skipped; trusted-ui Vite/TypeScript build succeeded and reported 0.11 MiB of UI resources.
- Rust `frontend_` filter: 12 passed; focused local folder/archive inspection tests: 2 passed, including frontend size reporting from both sources.
- `git diff --check`: passed in both checkouts at last review.

Manual acceptance is still required because jsdom does not implement WebKit Shadow DOM rendering, native fonts, physical panel resizing, macOS focus behavior or Web Component overlays/portals. The native macOS dev build and isolated local-install preview are now verified; screenshot/accessibility evidence confirms the displayed bundle size is 0.11 MiB and the limit 32 MiB. On confirmation, install/run the SDK example, confirm `ui/built/index.css` affects only its view, inspect light and dark themes, narrow/wide layouts, keyboard focus and Shoelace interactions, and verify body-level overlay behavior. Installing the trusted frontend through the GUI executes its JavaScript; stop at the visible Install button until the user explicitly approves that action.

## Why not unlimited plugin size?

Compiled UI libraries, fonts and images add to archives and may be captured into memory for the lifetime of running frontend snapshots. Unbounded packages permit disk/decompression pressure; unbounded active snapshots multiply memory pressure and can affect the host process. The per-plugin, aggregate and owner caps are separate guardrails. They are conservative host operational limits, not guarantees that every framework build fits; report actual bundle size and reassess limits with measured package/runtime data rather than removing bounds.
