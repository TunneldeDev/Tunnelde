# Settings

[简体中文](../../zh-cn/guide/settings.md)

File icon themes are available under **Files → Browsing → File icon theme**. Automatic
uses an installed icon theme; Plain file icons disables plugin icons. A specific selection
is preserved in profiles and exports, even if that package is temporarily unavailable.

Preference changes from application windows, approved plugins and update-check
metadata share an ordered save service. Each change merges into the latest confirmed
settings; a failed save retains the previous values. Profiles also preserve advanced
shortcut priorities, propagation rules, detail visibility and terminal clipboard
preferences. Profile files remain version 1 and exclude update-check timestamps.

## Settings JSON

Select **Open JSON** in the settings search toolbar to open the virtual
`settings.json` tab. Reopening focuses the existing tab, including in a separate
window. Save with the editor's save action or `Ctrl/Cmd+S`.

Settings use the groups `general`, `appearance`, `workspace`, `terminal`, `files`,
`transfers`, `editor`, `monitoring`, `shortcuts`, `network`, `updates` and `plugins`.
You can save a partial document, omitting preferences you want to keep. For example,
this changes the theme, terminal scrollback and editor tab size.

```json
{
  "appearance": {
    "theme": "dark"
  },
  "terminal": {
    "scrollback": 10000
  },
  "editor": {
    "tabSize": 4
  }
}
```

Older flat drafts such as `{"terminalScrollback": 10000}` remain accepted and are
rewritten into the grouped tree after a successful save. Flat and grouped entries
can coexist when they refer to different settings. Keep one representation of each
setting. Unknown groups or fields and duplicate flat/grouped aliases are rejected.
A rejected save retains your draft for correction or conflict review.

`plugins.uiProviders` and `plugins.mountHostDetailsSelection` hold host-owned
selections. Edit each plugin’s own values under **Settings → Plugins → &lt;plugin name&gt;**.
Map IDs retain their literal spelling, including dots. Saving compares each edited
preference with its original value and preserves other current preferences.

## Fonts

**Settings → Appearance → Font management** lists installed system fonts and imported
fonts. Search and preview a font before applying it to interface text, shared
monospace text, or the editor's CJK fallback. The shared monospace choice affects
terminals, the editor and monospace information. The existing built-in font selector
remains the default; choosing it clears a custom monospace override.

Import **TTF, OTF, WOFF or WOFF2** files up to **64 MiB** each. Imports are copied into
managed application data, validated in the WebView, and deduplicated by content.
They are not installed system-wide and no fonts are downloaded automatically.
TTC/OTC collection imports are not supported. Refresh the system font list after
installing fonts through the operating system.

The editor uses system CJK fonts by default and calibrates their widths against the
selected monospace face. Glyph coverage and appearance depend on available fonts;
a machine without suitable CJK fonts uses its WebView fallback. Unavailable choices
are retained with a default fallback. Reimporting the same font restores its identity.
Deleting an active import resets the affected choices; resetting preferences retains
imported files. Changes reach docked and separate windows without reconnecting SSH.

Settings profiles include font references, **not font files**. Import the same font on
another machine to restore an imported choice. Font files follow the database storage
location during managed data migration.

## Application updates

**Settings → Updates** contains the current version, checks, installation progress and
collapsible release notes. All update actions use this section instead of opening a new
page. Choose **Stable** or **Public beta (Beta)**, and **GitHub** or a compatible custom
HTTPS source. Development snapshots are not offered by in-app updates. Default:
Stable for all builds, GitHub source, automatic checks once a day, manual download/installation.
Legacy Nightly preferences migrate to Stable; saved Stable/Beta choices are preserved.
Every-startup and weekly checks are also available. Expand the release notes to review
the published changes between the installed and target versions. See the update guide
in [English](updates.md) or [简体中文](../../zh-cn/guide/updates.md) for history coverage and limits.

Custom source addresses use exactly one `{channel}` in the URL path, e.g.
`https://updates.example.com/{channel}/latest.json`; use **Apply** to save an edited
address. A source must serve Tauri manifests and signed packages, rather than just a web
page. Source selection and per-feature proxies are separate preferences. See
[release operations](../development/release/releases.md#in-app-channels-sources-and-ota) for mirror requirements.

Switching to Stable never installs an older version on its own. A manual check can offer
the latest official version as a [rollback](updates.md#roll-back-to-the-latest-official-release).
Update checks do not automatically download packages, and installation restarts the app. Sources,
channels and check frequency are included in settings profiles.

## File transfers

File transfer optimization is enabled under **Settings → Files → Transfers**. Concurrency,
segment size and per-segment request depth default to Automatic and can be overridden
individually. Turning optimization off retains the manual choices for later use. Changes
apply when starting/resuming a transfer; see [transfer behavior](network-storage.md#transfer-performance).

Automatic transfer compression also defaults to enabled. It compresses blocks only
when this saves traffic, skips tiny tasks and falls back to SFTP on unsupported
hosts without installing software. The compression toggle is independent of manual
segment choices and is included in exported profiles. Turning optimization off
also disables compression until optimization is enabled again.

Total upload/download limits default to `0` (unlimited), use KiB/s, and apply live
across concurrent tasks. A running transfer's gauge button opens a temporary task
ceiling; the total ceiling still applies. Both preferences travel with profiles.

Open **Transfers** in the status bar, or F1 → **Background transfers**, to inspect
tasks from any page. Pin the list to keep it open while working. Drag its title to
move it and its edges/corners to resize it. The layout is remembered across reopen,
restart and tray restoration; Reset layout or double-clicking the title restores
the default placement. See [transfer controls](network-storage.md#pause-and-resume-transfers)
for keyboard adjustments and reconnect/cleanup behavior.

## Quick Access and plugin shortcuts

- F1 / Ctrl/Cmd+Shift+P opens Quick Access in command mode (`>`).
- Ctrl/Cmd+P searches files in the selected directory and existing tabs.
- Ctrl/Cmd+Shift+F opens content search (`%`). `@` searches saved hosts.
- Settings → Keyboard Shortcuts includes installed plugin commands and views.
  Searching this metadata never launches a plugin. Invocation still requires runtime
  consent and executable-plugin approval. These custom bindings are exported in profiles.
- When an installed or updated plugin introduces a shortcut conflict, keep either binding,
  retain both, or open the filtered conflict in Settings. Retained conflicts are highlighted;
  matching commands can run together. Filter with `@is:conflict` and
  `@plugins:plugin-id,another-id`. See the [shortcuts guide](shortcuts.md).
- From a terminal, F1 and Ctrl+Shift+P open Quick Access. Ctrl+K and Ctrl+P retain
  their shell behavior; macOS Command shortcuts remain application shortcuts.

Content search uses a visible local/SSH directory, literal case-insensitive matching,
and no shell. It skips links, hidden/build directories, binary and oversized files,
and stops at 100 matches, 4,000 entries, 8 directory levels, 8 MiB read or 15 seconds
(plus bounded connection setup/close). Local and remote editor drafts override disk search
results and remain intact when navigating to a matching line.

Appearance starts with compact built-in palette choices and installed plugin themes. One plugin
can supply multiple named palettes; pure theme packs need no Node. Detailed region controls live
under **Appearance → Customize colors**, grouped by workbench, terminal, status and notifications,
and text and controls. Search for a color by name or by its API path, such as
`appearance.colors.updateAvailable`, to open its picker row directly.
Nested headings, indentation and guide lines distinguish the theme preference from its region
groups and individual colors. A custom main background also derives the global popup, dialog,
border and native-control palette; changing only one region leaves the global palette intact.
Applying a palette changes the base appearance, accent and full color map in one save. Manual
changes show the current custom state; uninstalling a theme provider preserves applied colors.

Appearance includes a full HSV/HEX/RGB picker for the accent and individual backgrounds: main
workspace, activity bar, sidebar, compact title bar, tab bar, editor, panel and status bar. Terminal
background, foreground and cursor have separate controls, and host dialogs offer the same picker
for host markers. The **Update notification** sample shows the status bar button colors even when
no update is pending. Its fill follows the accent until you set a separate color. Reset this row
to follow the accent again. The arrow and version number use a contrasting foreground.
Information, success, warning and error colors are independent. You can also adjust text,
borders, popups, raised controls, hover and selection backgrounds. These choices apply across
light and dark themes. Reset individual colors to inherit the theme. System title bars remain
controlled by the OS, and terminal ANSI colors are independent of workbench status colors.

Dragging previews colors without saving; Apply persists once, while Cancel/Escape restores the
latest saved preference. Terminal previews update existing instances and preserve output and
connections. Region resets remove overrides. Custom CSS retains precedence over appearance
settings. Plugin sources and Node setup live in their own Plugins settings category; resetting
ordinary preferences does not delete sources, grants, runtimes or installed plugins.

Open Settings from the bottom of the activity bar or press `Ctrl+,` (`Cmd+,` on
macOS). Search matches Chinese and English labels, descriptions and preference
names across all categories. **Modified only** compares saved preferences with
the current platform defaults. Each item shows its default and numeric range.
Appearance, Workspace, Terminal and Files group related preferences within the same page.
For example, Files separates Browsing, Sorting and Preloading; the preloading switch and child
directory count stay together. Indented navigation jumps to these inline groups. Group names
are searchable in Chinese and English, and changing categories scrolls back to the heading.

Switches and dropdowns save immediately. Numbers save on Enter or blur after
validation; Escape discards an incomplete number. Custom CSS uses an explicit
Apply button, and its draft stays available when changing categories. Pending
writes and failures appear above the category list. Each item has a reset action;
category and full resets require confirmation. Resetting preferences preserves
hosts, credentials, plugins, open tabs and unsaved editor text.

The Profile selector above Settings switches between saved preference snapshots in one action.
Choose **Save as profile…** to name the current applied preferences. Later edits mark the selected
profile as modified; **Update profile** explicitly replaces its snapshot after confirmation.
Manage profiles provides rename, apply, per-profile export and delete. Deleting a snapshot keeps
the current preferences. Names are unique, 1–64 characters, with up to 32 profiles stored locally.

The host applies the saved profile at its current content revision, rather than using a
previously downloaded UI snapshot. If the saved collection changes while you are choosing
or confirming, application stops without changing preferences; refresh and review before
retrying. Preferences and the active profile identity commit together. The identity
survives restart and is synchronized across windows. Importing clears that identity;
deleting the active profile keeps the applied preferences. Resetting or editing settings
keeps the identity, with the profile shown as modified until it matches again.

Import and export use native JSON file pickers. Export includes appearance, custom CSS, behavior,
terminal, editor, file view, keyboard preferences and proxy metadata/feature routes. Proxy passwords
remain in the local OS credential store and must be entered again on another computer.
It excludes hosts, passwords, SSH keys,
plugin configuration and credentials, history, open tabs and update records. Import checks the
format/version, size (512 KB maximum), setting names, types and supported ranges, then previews
the profile name and number of changed preferences before Apply. Cancellation changes nothing.
File reads and writes run in the background. Exports are written completely to a temporary file
beside the selected destination, then replace it; write failures keep the previous export intact.
Imports accept regular files, with bounded reads even if a file grows. Exporting to a folder,
symbolic link or read-only file is rejected.
Applying uses the same ordered save and cross-window synchronization as ordinary settings,
including native title bars, live terminal appearance and custom shortcuts. Existing update
records remain intact. An unapplied CSS draft requires confirmation before being discarded;
successful application resets numeric preference and CSS drafts. Imported settings can then be saved as a
named profile. Profiles do not change plugin grants, Node runtimes, SSH sessions or editor text.

Fresh installations use the operating system language and theme, comfortable
13 px interface text, bundled Fira Code at 14 px, a visible status bar and a closed
monitor panel. Windows uses compact window controls; macOS and Linux use the
system title bar. Updates retain previously saved preferences. New fields receive
their defaults without overwriting existing choices.

| Category           | Controls                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| General            | Language, title bar, close to tray, release background WebView, lightweight mode, macOS Dock visibility         |
| Appearance         | Theme, accent, density, UI/monospace font sizes, monospace font, motion                                         |
| Workspace          | Status bar, monitor panel, panel widths, startup restoration, host activation                                   |
| Terminal           | Scrollback, line height, cursor styles/blinking, scrolling, clipboard behavior, renderer, input history         |
| Keyboard shortcuts | Search commands, record bindings, detect conflicts, disable bindings and restore defaults                       |
| Files              | Hidden entries, folders first, sorting, directory preloading, icon themes, transfer tuning and bandwidth limits |
| Text editor        | Word wrap, tab width, spellcheck                                                                                |
| Monitoring         | Local and remote refresh interval                                                                               |
| Network & proxies  | Named HTTP/SOCKS5 proxies, per-feature/plugin routing, credential storage and connection tests                  |
| Updates            | Channel, source, check frequency, download/install progress and release notes                                   |
| Advanced           | Custom CSS, individual/batch storage relocation, full preference reset                                          |

Host-specific proxies and ordered jump hosts live in the host editor's collapsed
**Proxy & jump hosts** section. Open a forwarding host from the forwarding
sidebar to manage its port forwards. See [network and storage](network-storage.md) for route precedence, process-environment
behavior, transfer recovery and SSHFS dependencies.

A single click opens host details by default. **Workspace → Host activation** can change
the single-click and Enter action to connect a terminal or edit the host. Double-click
always connects a terminal. **Connect directly when activating a host** is enabled by
default. A terminal connection uses the saved password or key without an
extra Connect click. SSH still verifies the actual server key before authentication.
Unknown or changed keys, missing credentials and authentication failures open the
connection dialog; trust is never granted automatically. Turn the preference off
to review the connection dialog every time.

Create or edit a host to save a password directly in the operating system credential
store. The saved value is never shown or included in host metadata or settings
profiles. Leave the field blank to retain it, enter a replacement to change it, or
choose **Remove saved password**. Changes apply only on Save; removal can be undone
before saving. If storing a password fails, the draft remains open for retry and
does not create another host.

Workspace restoration restores tabs and layout on the next launch; it does not
automatically reconnect SSH sessions.

## Manual encrypted backup with WebDAV or S3

Open the cloud button beside **Settings → Profile**. Pick one scope and use a different
object URL for each. Nothing runs on a schedule. To move data between devices, upload
on the first device, then review the same URL and restore on the second.

- **Applied settings** uses the current portable profile (512,000 bytes). It includes
  CSS, keyboard shortcuts, update sources and proxy metadata including usernames.
  It excludes named snapshots, unsaved edits, credential stores, installed fonts,
  plugin data, history, workspace files and open sessions.
- **Saved hosts** includes all saved hosts, notes, folders, jump routes, associated
  proxies, forwarding and mount configuration (up to 500 hosts and 4 MiB).
  It excludes passwords, private keys, key paths and proxy password verifiers.
  Review notes and custom settings for sensitive text you may have entered yourself.

Enter a full HTTPS file URL in an existing WebDAV directory with Basic authentication,
or an S3 object URL including the bucket and key, the signing region and an access key
pair. For example, use `https://my-bucket.s3.us-east-1.amazonaws.com/settings.tdb`.
Path-style S3 endpoints also work if supported by the provider. Use the final endpoint
without redirects, query strings, fragments or embedded credentials. Temporary session
tokens and presigned URLs are unsupported. Grant read access and, for uploads, write
access. For a missing key, S3 may require ListBucket permission to return 404 instead
of 403. Check the system clock and default proxy route if requests fail.

Use a separate passphrase of at least 12 characters. Keep it somewhere safe. Tunnelde
encrypts locally with Argon2id and XChaCha20-Poly1305 and forgets the form on close.
The service sees the object name, size and timing. It cannot recover a lost passphrase.

**Review backup** reads the object. A missing object requires repeating the passphrase
before upload. An existing backup must decrypt and match the selected scope. Review its
timestamp, changed settings or host counts. Confirm replacement only if you intend to
lose the previous remote copy. Use a service that enforces conditional PUT. Creation uses
`If-None-Match: *` and replacement requires a strong ETag with `If-Match`. If the service
ignores these conditions, concurrent writes can overwrite data. Use a new URL to keep
older versions or change the passphrase. After a conflict or uncertain upload, review
again before retrying. There is no automatic merge, version history or rollback detection.

**Restore settings** requires confirmation. It replaces applied preferences, clears
the active profile and can remove saved passwords for changed proxies. Back up current
preferences before restoring. **Review hosts in main window** opens the normal
[host import preview](network-storage.md#import-and-export-host-configuration).
Select hosts, resolve conflicts as copies and check mount paths before importing.
Re-enter credentials on the destination. Each scope commits separately. When moving
both, restore settings first so a later settings replacement cannot remove proxies
added by host import. The host preview represents the downloaded snapshot even if
the remote object changes afterwards.

## Storage locations

**Advanced → Storage locations** separates the database, installed plugins, plugin data
and chats, managed SSH keys, managed Node runtimes, cache/temporary files, logs and remote
deployment records. Choose an empty or new destination using the native folder picker.
Select multiple categories and **Choose parent folder** to give each its own subfolder.
Use **Reset location** for one category or **Reset selected locations** for a batch.
Resetting schedules a return to the displayed default path and migrates current data by
default. Previous data already at that default is archived separately for recovery;
the database/cache shared root and other categories remain in place. Recovery paths
are listed after the move. See [storage locations](storage.md)
([简体中文](../../zh-cn/guide/storage.md)) for details.
Copying existing data is enabled by default; switching it off starts that category empty
and is explicitly shown in the review. Review all source/destination paths before scheduling.

Changes apply on the next full application start, before opening SQLite, log writers or
plugin processes. Fully quit, including tray operation, and reopen after finishing active
work. Closing only the window does not migrate data. Current resources continue to use
their current locations until then. The settings page can cancel a scheduled plan.

Migration checks path conflicts, nesting, available space on recognized local disks and
unsupported links. It copies into separate staging directories, verifies SHA-256 for every
file, and switches all selected locations only after every copy is ready. Originals remain
as recovery copies; Tunnelde does not delete them. An interrupted publication is reused
only when its contents still match the source. A conflicting destination is preserved and
the app continues using original locations, with recovery details in Settings. Correct the
conflict or cancel and select new empty destinations. Individual inventories are bounded to
200,000 entries and 64 directory levels. Other processes should not write application data
while it is being migrated.

`storage.json` is a small bootstrap index in the original app-data directory. It retains
pending changes and previous locations. Storage locations are machine-specific and are
excluded from profiles and settings exports. `TUNNELDE_PLUGINS_DIR`, when set, owns the
plugin location and disables relocation of that category in Settings.

System keychain credentials, external key files, workspaces, transfer destinations and
remote files are not relocated. The database and cache migrate only their named resources,
not unrelated files in their original shared parent. Managed key and runtime references
are adjusted when their copied destination exists. Plugin-owned absolute paths may require
adjustment inside that plugin. User-authored directories are never merged or overwritten.

Hosts, Plugins and Trusted Hosts can move from the sidebar into workspace tabs using
their title drag handles or title menus. Drag a panel to a tab group or workspace edge
to reorder or split it, then drag it back to the activity bar/sidebar or choose Return
to sidebar. Search, expansion and scroll state survive moves. Clicking its activity
icon hides and restores a docked panel while retaining its position, size and live state.
The panel menu also provides Return to sidebar. Each pane can be locked as the destination
for new pages, independently of keyboard focus.

Drag the separators to resize sidebars or split panes. Dimensions preview while you
drag and are saved when you release the pointer. Press Esc to discard a drag;
losing window focus also restores the saved dimensions. Focus a sidebar separator
and use Left/Right to resize it, or Home/End for its minimum/maximum width. Workspace
separators use arrows along their split direction; Home or double-click centers them.

macOS keeps the application and sessions running when its close button is used. **General →
Show in Dock while running in the background** defaults to off. With it off, closing
the window removes its running Dock presence; use the menu-bar tray or launch the app
again to restore it. Restoring returns normal Dock behavior. Minimizing retains the
Dock icon, and Quit exits rather than hiding the window.

**General → Release WebView while in tray** is on by default. After closing to the
tray (automatic on macOS, opt-in on Windows/Linux), the application checkpoints its
workspace and destroys the hidden window. Native SSH sessions, transfers, forwards
and plugin processes continue; restoring from the tray, Dock or a second launch
recreates the window. Terminal screens, scrollback, incomplete input, editor drafts
and caret, file locations and view drafts remain in process memory. These snapshots
are not saved to disk and do not survive Quit or a crash. In-flight view operations
and dialogs defer suspension until they finish. If a checkpoint cannot be created,
the hidden window stays alive to retain the user's work. Turning the setting off
keeps the hidden WebView alive instead.

**General → Lightweight mode** is off by default. Turning it on releases terminal
GPU renderers, suppresses speculative directory preloads and sets local/remote
monitor sampling to at least five seconds. Manual navigation, transfers and SSH
connections continue normally. Existing renderer, preloading and sampling
preferences are preserved and resume when lightweight mode is turned off. Both
background preferences participate in settings export/import and named profiles.

Plugins settings also provide restricted mode, per-plugin approval/revocation, runtime
selection and marketplace sources. `--safe-mode` and `--restricted-mode` force restricted
mode for the current process, including an already-running single instance. Executable
Node/WASM plugins stay stopped while pure theme packs remain available. After an abnormal
exit following plugin execution, startup enters restricted mode and offers recovery.
Installing an update records a planned restart after package verification, so automatic
relaunch does not trigger crash recovery. Explicit restricted mode remains enabled;
failed installations restore the running process's recovery marker.

Terminal settings apply to open terminals without reconnecting. Reducing
scrollback discards lines beyond the new capacity. Smooth scrolling follows the
motion preference; reduced motion disables it. Right click opens a menu by default.
Optional modes paste directly, or copy a selection and clear it before the next
paste. Shift+right click always opens the menu. Copy-on-select is off by default.
Automatic rendering uses WebGL when available and falls back to DOM rendering.
The scrollable preview uses the same terminal settings. With copy-on-select enabled,
user-triggered OSC 52 clipboard writes from mouse-aware terminal tools are supported;
clipboard read requests are blocked. Command-history panes refresh after successful
recording, including when docked elsewhere.

Both the preview and connected terminals use Unicode 15 grapheme widths for Chinese,
emoji sequences and modern terminal tables. A streaming UTF-8 decoder preserves
characters split across SSH packets.

Hidden entries include dotfiles and the Windows hidden attribute for local files.
They still participate in collision checks. `Ctrl+H` / `Cmd+Shift+.` toggles visibility
when the file list has focus. A newly created or renamed hidden item temporarily
reveals itself. Sorting is natural by name, with folders first by default; unknown
modification dates stay last. Preloading warms the parent and up to the configured
number of child directories, with at most two background requests across both
panels. A count of zero warms only the parent; switching preloading off stops new
background requests.

Editor preferences change presentation only: they do not reindent or rewrite
existing content. Monitoring shares requests between views and pauses while
hidden. Turning workspace restoration, status visibility or motion on/off does
not close sessions or discard editor drafts. Remote CPU, memory, network and disk
read/write use timestamped timelines with labeled dashed scales and mouse/keyboard
sample inspection. Missing disk samples are shown as unavailable rather than invented
zero readings.

## Output and diagnostic logs

Update failures identify the request source/stage, HTTP status and rate-limit
evidence. When available, the log includes quota/remaining requests, reset time
(Unix seconds), retry delay and GitHub request ID. A 403 is treated as a rate limit
only when the quota headers indicate it; other 403 responses remain source errors.
The log records automatic public-feed fallback and its outcome. Transport failures
retain a bounded cause chain with URL-like values removed; URLs, query tokens and
proxy credentials are not logged. **Settings → Updates** shows the final failure;
an API failure alone does not imply the public-feed fallback also failed.

Click **Output** in the status bar, search for **Show output** in F1, or use
`Ctrl+Shift+U` (`Cmd+Shift+U` on macOS). Settings also links to this same panel.
It initially opens below the workspace; drag its title or tab to move it to any
pane. The status bar button hides and restores it, preserving its location, size
and filters. Output does not add an activity bar button.

The channel selector includes application diagnostics, recorded operations,
runtime information, modules and individual plugins. Text and minimum severity
filters narrow the visible entries. Logs are displayed as readable text with time,
level and source. Severity colors follow the theme: INFO is green, DEBUG cyan,
WARN amber and ERROR red; timestamps are muted and sources use cyan.
Word wrap, copying, follow output, refresh and original log/folder
actions are available. Scrolling away from the bottom pauses following without
stopping collection. Clearing affects only the display and does not delete logs.

Only visible panels poll, every two seconds without overlapping requests. Reads
are incremental and bounded to 256 KiB; display retention is at most 2,000 entries
and approximately 1 MiB of text. Incomplete lines wait for the next read. New files
use the UTC daily name `YYYY-MM-DD.tunnelde.jsonl.log`; module and plugin channels
are derived from structured fields in that file. Older `tunnelde.log.YYYY-MM-DD`
files remain readable. Diagnostics may contain private information; review them
before sharing.

## Remote process management

The remote process manager supports automatic refresh, CPU/memory, disk I/O,
available TCP/GPU telemetry, searchable user/group details and sortable, paginated
rows. See the [English guide](monitoring.md) or
[中文说明](../../zh-cn/guide/monitoring.md) for permissions and metric definitions.
