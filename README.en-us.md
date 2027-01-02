# Tunnelde

[简体中文](README.zh-cn.md) · [Website](https://tunnelde.dev/en-us/) · [Download](https://tunnelde.dev/en-us/download/) · [Documentation](https://docs.tunnelde.dev/en-us/) · [Plugin marketplace](https://plugins.tunnelde.dev/en-us/)

A desktop SSH and SFTP workbench for Windows, macOS and Linux, built with Tauri 2,
Rust, React and TypeScript.

Drawing on GitHub and VS Code design and interaction patterns, Tunnelde brings sidebars,
tabs, splits and Quick Access to remote work. Extend commands, panels, themes and file
tools with plugins, and use lightweight mode to reduce rendering and sampling overhead.
See the [feature screenshots](README.md#从连接到管理在一个工作区完成) on the project home page.

## Install

Choose an installer on the [download page](https://tunnelde.dev/en-us/download/) or browse all versions on [GitHub Releases](https://github.com/TunneldeDev/Tunnelde/releases).

| Platform                          | Downloads                                  | Updates                                         |
| --------------------------------- | ------------------------------------------ | ----------------------------------------------- |
| Windows 10/11 x64                 | NSIS `.exe`                                | In-app updater                                  |
| macOS 12+, Apple Silicon or Intel | Matching `.dmg`                            | In-app updater for signed releases; manual upgrade for older builds |
| Linux x64                         | AppImage or `.deb`, WebKitGTK 4.1 required | In-app AppImage updates; manual deb updates     |

The desktop application does **not** bundle or require Node for SSH, SFTP, monitoring,
settings or theme packs. Executable Node plugins require a separately selected runtime;
Tunnelde asks before discovering or using your system Node. Official macOS release packages
use the persistent signing identity configured by the release workflow. Automatic installation
requires the `.app` and its containing folder to be writable, such as `/Applications` or
`~/Applications`, and the app must be outside a mounted disk image or App Translocation
location. Older macOS builds that predate the automatic updater need one manual DMG upgrade.
See [application updates](docs/en-us/guide/updates.md) for the installation conditions.

Update controls live in **Settings → Updates**: choose **Stable** or **Public beta (Beta)**, and the official **GitHub** source or a compatible **custom HTTPS source**.
The update channel defaults to Stable, including on Beta installations.
Automatic checks default to once daily; downloading and installing remain manual.
Windows and AppImage use signed full-package updates. Switching to Stable never
automatically downgrades a newer beta. See [update channels and mirrors](docs/en-us/development/release/releases.md#in-app-channels-sources-and-ota).

## Workbench

- Organize, search, tag, favorite and reorder hosts. Filter inside the search field with
  `@tag:PublicNet`, `@tag:"Production East"` or `@is:favorite`; choose tag suggestions
  with the mouse or arrow keys and Enter. Connect with passwords, key files
  or pasted private keys. Save passwords while editing a host and double click to
  connect directly; unknown or changed server keys still require explicit trust.
- Use an xterm.js terminal with ANSI colors, Unicode grapheme widths, monospace fonts,
  native clipboard integration, configurable mouse behavior and live command history.
- Browse local/remote locations independently in details or Finder-style columns.
  Expand breadcrumb folders, edit the full path, type a name to select it, and resize
  or detach file panels. Sort, filter, group, rename inline, create files or folders,
  connect file management directly to a saved host, and drag transfers. Select a file
  and press Space or click Preview to read local/remote text and rendered Markdown.
  Install compatible icon and preview providers from the marketplace for additional
  file types. Check each provider’s runtime and permission requirements. Media playback
  depends on the operating system’s codecs.
- Configure proxies per feature, connect through ordered SSH jump hosts, pause and
  resume file transfers with speed, remaining bytes and time estimates, and manage
  local or remote TCP forwards from the activity bar, host page or SSH terminal toolbar.
  Removing an unfinished transfer
  cleans its recorded staging files; offline cleanup retries after reconnection.
  A compact status-bar entry opens background transfers from any page, with grouped
  tasks, expandable details and temporary speed limits. Drag its title to move it,
  resize from any edge or corner, and retain its layout across reopen and restart.
  Optimized transfers use bounded SFTP request pipelines, automatic segmentation
  and shared connection budgets. Adaptive compression and bounded in-memory archives
  reduce small-file round trips on compatible SSH hosts.
  See [network and storage](docs/en-us/guide/network-storage.md) for behavior and limitations.
- Drag tabs and sidebar panels into splits. Browse pages and plugin details in a reusable
  italic preview tab; select the same item again, double-click its tab, or interact with
  its controls to keep it open. Each pane has its own preview slot. Lock a pane as the
  destination for new pages; hide and restore docked panels with placement and size remembered.
- Inspect remote CPU, memory, network and disk I/O timelines with scales, timestamps
  and mouse or keyboard sample inspection. Process termination requires confirmation.
- Customize themes, individual colors, fonts, terminal behavior and keyboard shortcuts.
  Export preferences and switch named profiles without exporting hosts or credentials.
- Relocate settings/database, plugin packages and data, managed keys/runtimes, cache, logs
  and deployment records in **Settings → Advanced → Storage locations**. Choose folders
  individually or in a batch, review destinations, and fully quit/reopen to apply.
  Copies are verified before switching, and originals are retained for recovery.
- Choose native or compact title bars. Closing to the tray releases the WebView by
  default while native SSH sessions and transfers continue. Reopening restores the
  workspace, terminal screens and unsaved drafts. General settings also offer a
  lightweight mode that avoids GPU terminal rendering, directory preloading and
  frequent monitor sampling. On macOS, background Dock visibility is configurable.
  Use Quit to exit.

## Plugin ecosystem

Browse the [plugin marketplace](https://plugins.tunnelde.dev/en-us/) for commands, panels,
themes, file tools and AI assistants. Check each listing for capabilities, runtime requirements
and permissions before installing.

Supported assistant integrations can run locally or on a connected SSH host. Setup,
authentication, approval modes and available safeguards vary by plugin and execution target;
see the [assistant guide](docs/en-us/guide/ai-assistants.md) for details. Executable plugin permissions
are not an operating-system sandbox for arbitrary code or shell commands. Using a system
Node runtime requires explicit consent.

Start a plugin with the [project template](https://github.com/TunneldeDev/Tunnelde-plugin-template)
and [SDK documentation](https://docs.tunnelde.dev/en-us/sdk/). Each plugin publishes its own
packages. The [publishing guide](https://plugins.tunnelde.dev/en-us/publish/) explains how to
submit a release to the [Hub registry](https://github.com/TunneldeDev/Tunnelde-hub).

## Documentation

- File browser, column layouts and keyboard navigation: [English](docs/en-us/guide/files.md) · [简体中文](docs/zh-cn/guide/files.md)
- Settings and profiles: [English](docs/en-us/guide/settings.md) · [简体中文](docs/zh-cn/guide/settings.md)
- Proxies, jump hosts, transfers and SSHFS: [English](docs/en-us/guide/network-storage.md) · [简体中文](docs/zh-cn/guide/network-storage.md)
- Keyboard and mouse shortcuts: [English](docs/en-us/guide/shortcuts.md) · [简体中文](docs/zh-cn/guide/shortcuts.md)
- AI local/remote setup: [English](docs/en-us/guide/ai-assistants.md) · [简体中文](docs/zh-cn/guide/ai-assistants.md)
- Plugin overview and compatibility: [English](docs/en-us/guide/plugins.md) · [简体中文](docs/zh-cn/guide/plugins.md)
- Plugin development and security: [English](docs/en-us/development/plugins/README.md) · [简体中文](docs/zh-cn/development/plugins/README.md)
- Architecture and data locations: [English](docs/en-us/development/architecture/architecture.md) · [简体中文](docs/zh-cn/development/architecture/architecture.md)
- Local API and CLI (seven stable v1 methods): [English](docs/en-us/development/automation/local-api.md) · [简体中文](docs/zh-cn/development/automation/local-api.md)
- Troubleshooting: [English](docs/en-us/guide/troubleshooting.md) · [简体中文](docs/zh-cn/guide/troubleshooting.md)
- [Optional native helper](docs/en-us/development/tooling/native-helper.md)
- [Changes by release](CHANGELOG.md)

Read the [user guide](https://docs.tunnelde.dev/en-us/guide/) or [development documentation](https://docs.tunnelde.dev/en-us/development/) online. The [repository docs](docs/README.md) follow this checkout.

## Development

Development requires Rust 1.92+, Node 24+, pnpm 10+ and the platform WebView build
dependencies. These requirements apply to contributors, not ordinary desktop users.

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

```sh
pnpm check
pnpm i18n:check
pnpm version:check
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

Source layout:

```text
src/                 React workbench, UI primitives, feature stores and i18n
src-tauri/           Rust SSH/SFTP core, plugin APIs, native integration and updater
tests/fixtures/     Test inputs and frozen plugin compatibility samples
scripts/            Build, validation, packaging and release tools
docs/               User and developer documentation
```

Use [Contributing](CONTRIBUTING.md) / [贡献指南](CONTRIBUTING.zh-cn.md) for contribution
requirements and [release operations](docs/en-us/development/release/releases.md) for publishing.
`pnpm build:local` creates an unsigned local build without requiring an updater signing key.

## Contributors

<a href="https://github.com/TunneldeDev/Tunnelde/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=TunneldeDev/Tunnelde" alt="Tunnelde contributors" />
</a>

## License

Citation metadata is available in [CITATION.cff](CITATION.cff).

[GNU GPL version 3 only](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md).
