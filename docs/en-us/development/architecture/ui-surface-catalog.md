# UI/UX surface catalog

This catalog records design conventions and implementation locations for design and review. It is
not a claim that every surface has passed visual acceptance. Update the relevant row whenever a
surface changes: include its location, hierarchy, actions, narrow layout and states. Shared controls
are covered in [UI controls](ui-controls.md); ownership is covered in [panel layout](panel-layout.md).

## Shared rules

Keep the workbench → panel → section → content row hierarchy. Use existing theme tokens and
`components/ui` controls. Pages use the existing `.page` padding of 20px/24px and 14px gaps;
ordinary cards use 14px padding and compact sections generally use 12px. Terminal/editor content
and table rows retain their own density.

Host protocol and SSH key source (`features/hosts/editor/HostProtocolFields.tsx`,
`HostEditor.tsx`) and RDP resolution mode (`features/rdp/RdpDisplaySettings.tsx`)
use `components/ui/form/Segmented.tsx`. Each group has one Tab stop at its selected
radio, with wrapping arrow selection and focus. Keep the existing layout and
focus styling at wide and narrow widths in both themes. Mode changes update the
owning fields while preserving host ports and custom RDP dimensions.

The default workbench and terminal use the silver folder mark’s slate background and mist-blue
accent. Light mode pairs cool white surfaces with a darker steel blue. Primary buttons and active
switches use the accent foreground for contrast. Saved custom colors take precedence.

Place related creation actions together on the right of the section heading, followed by help,
refresh and overflow as applicable. Wrap a toolbar when space runs out; never cover the heading.
Keep creation discoverable outside empty states. Runtime actions belong to their group or row;
form save/cancel belongs at the bottom. Errors, consent and recovery information stay visible.
Pages scroll instead of shrinking cards until their contents overlap. Separate cards have complete
borders.

Terminal and other tab-header toolbars (`components/layout/TabBarToolbar.tsx`, `tabBar.css`)
switch directly between inline controls and the overflow menu when resized. Commit reserved width,
visible controls and the menu before paint; do not animate position, size or transforms. Retain
control instances, menu actions, keyboard access and color/opacity feedback.

Important information must remain visible in the current flow: blocking errors and import conflicts
use error-colored borders/tints, an icon and a specific reason; generated passwords and security
consequences use a prominent warning area. Pair color with text. Do not hide these in tooltips,
newly appearing buttons or silent switches. Generated export passwords open a separate save-password
dialog with selectable text, explicit copy, cancel and “I saved the password — export”. Do not open
the file save flow before confirmation.

Forwarding host import uses shared host search for name, address, username and port. Select all and deselect all affect the current results, while selections persist across searches. The import count includes all selected hosts that are still eligible. Empty source lists and unmatched searches have separate messages, and controls are disabled during import. After a partial failure, successful copies leave the import list and the remaining selection can be retried. Satellite panels reconcile successful local copies with coordinator updates and removals.

## Surface registry

| Feature and source location                                                                                                                                                                       | Hierarchy and presentation                                                                                                                                                                                                                                                                                                                                                                                                     | Actions, narrow layout and states                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workbench, docked/floating panels: `components/layout/WorkbenchPanel.tsx`, `PanelWorkspace.tsx`, `panelWorkspace.css`                                                                             | One panel heading; shared content across tabs, splits and floating containers                                                                                                                                                                                                                                                                                                                                                  | Actions on heading right; menu alternative to drag; preserve drafts, selection and focus; distinguish staging, loading and failure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Host tree: `components/layout/HostTree.tsx`, `HostRowFields.tsx`                                                                                                                                  | Search/filter above groups, hosts and secondary fields                                                                                                                                                                                                                                                                                                                                                                         | Create/import/group/view/overflow in panel heading; saved folder rows drag before or after sibling folders; host rows drag to reorder or move between groups; matches include discovered hosts, distinct selection and keyboard focus; fields wrap; only consecutive clicks on the same tree/table row count as a double click to connect; double clicks on rows do not select text; details remain selectable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Host table: `components/layout/HostTable.tsx`, `hostTable.css`, `lib/hosts/columns.ts`                                                                                                            | Shared column tracks for heading and rows; default name/address/user distribute available width, with readable minima 120/140/96px                                                                                                                                                                                                                                                                                             | Persist explicit widths; scroll the whole table below its minimum width; no pinned name covering other cells; vertically sticky heading; full-row hover, selection and focus; sort, resize and reorder                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Host export/import: `features/hosts/HostTransferDialogs.tsx`, `hostTransfer.css`                                                                                                                  | Export options → separate password confirmation → file save; import preview → conflict handling → apply; explanations and warnings have distinct hierarchy                                                                                                                                                                                                                                                                     | Explicit generated-password confirmation; cancel preserves the same password/settings; direct and dependent conflicts use error border/tint, icon and reason; copies mode explains resolution; blocked import remains disabled with a visible reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Host details: `features/hosts/HostPage.tsx`, `styles/app.css`                                                                                                                                     | Host heading → details card → contributions                                                                                                                                                                                                                                                                                                                                                                                   | Wide: host name/address left, actions right. Narrow: the action group flows below the identity and buttons wrap as needed; long names, addresses and button labels wrap. All actions stay available (duplication still requires confirmation for saved hosts). In details mode a single click previews any protocol. Double-click and Connect replace the matching preview in the same pane for SSH, RDP and VNC. Pinned or explicitly kept details stay open. The global host count belongs in the status bar. Keep the 14px card gaps, complete borders and no vertical card shrink.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Forwarding host list (`features/forwarding/ForwardingPanel.tsx`, `features/forwarding/components/ForwardingPanelView.tsx`) | The main sidebar uses shared host controls for its separate forwarding tree and table. Selecting a host opens a detail tab. The native window keeps the host list and selected detail together, stacked when narrow | Small icons provide creation, import, groups, batch actions and columns. Narrow toolbars group actions into menus. The main window supports subgroups, favorites, drag and drop, search and scoped start/stop |
| Port and proxy forwarding: `features/forwarding/ForwardingSection.tsx`, `features/forwarding/components/ProxySection.tsx`, `forwarding.css`                                                       | Port forwarding and proxy forwarding remain peer sections inside the selected forwarding host panel. The detail page uses shared page padding, spacing between cards and local vertical scrolling, with non-shrinking sections while editing. Groups and rows have separate hierarchy                                                                                                                                                                                                                                                                                      | Add forwarding/add group or proxy group → help → refresh on the relevant section; bulk actions near rows; local forms/errors; editor fields fill the container grid without field-level fixed widths. Toolbars wrap and switch to one column when narrow                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Connections/quality: `components/layout/ConnectionStatus.tsx`, `connectionStatus.css`, `features/connect/connectionQuality.css`                                                                   | Summary/status indicator then expanded details                                                                                                                                                                                                                                                                                                                                                                                 | Disconnect follows connection; text accompanies state colors; distinguish connecting, disconnected and failed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Work activity status: `components/layout/StatusBar.tsx`, `store/statusActivity.ts`                                                                                                                | A shared activity lifecycle drives the lower-left indicator; idle is Ready, startup and active request types have localized labels                                                                                                                                                                                                                                                                                             | Track startup, plugin listing, marketplace requests, host loading and SSH connections; overlapping work remains active until every tracked request settles                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Terminal: `features/terminal/TerminalPage.tsx`, `NativeTerminalPage.tsx`                                                                                                                          | Full available content area, monospace character grid and separate tools                                                                                                                                                                                                                                                                                                                                                       | Shared commands/shortcuts; resize without reconnect; loading/disconnect/retry distinct; same content and theme in satellite; after background WebView release, restore tools, screen and parser state using the existing session                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| File browser: `features/sftp/SftpPage.tsx`, `NativeFilePage.tsx`                                                                                                                                  | Path/tools above aligned file list; name primary, size/time secondary                                                                                                                                                                                                                                                                                                                                                          | Navigation/refresh/transfers near path; distinguish selection, loading, empty, failed and disconnected; allow scrolling. File toolbar history provides persistent same-source move/delete undo with conflict protection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| File editor: `features/editor/EditorPage.tsx`, `EditorPreview.tsx`, `CodeEditorSurface.tsx`, `CodeEditorSurface.css`, `NativeEditorPage.tsx`                                                      | Document toolbar, editing surface and status; native caret/selection/line numbers/monospace metrics; Markdown source, full preview or left-source/right-preview modes                                                                                                                                                                                                                                                          | Opening a file or source preview starts an eligible approved highlighter on demand. Encoding selector and icon-only save/format/setup actions with delayed, focus-accessible tooltips in the wrapping toolbar; one Markdown view icon opens a radio menu with text labels and the selected mode; live draft preview renders the whole document, with independently scrolling panes and an adjustable split retained across panel moves; mode switches retain editor selection and undo history; close shortcut works inside editor inputs and confirms unsaved changes; find/replace stays legible, encoding popup stays above the find panel; staging inert, committed view restores draft/location; retired reads cause no false failure, real failures keep diagnostics                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Preview: `features/sftp/preview/previewPanel.css`, `NativePreviewContent.tsx`                                                                                                                     | Content first, type-specific local tools                                                                                                                                                                                                                                                                                                                                                                                       | Loading/unsupported/failed states; no duplicate resource owner on move; staging read-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Tasks/transfers: `features/tasks/backgroundTasks.css`, `features/sftp/transferTasks.css`                                                                                                          | Status summary → tasks → item progress/results                                                                                                                                                                                                                                                                                                                                                                                 | Pause/resume/cancel follow item; textual running/attention state; hiding is separate from cancellation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Output/diagnostics: `features/output/OutputPanel.tsx`, `output.css`, `components/ui/overlay/DiagnosticNotice.tsx`                                                                                 | Fixed tools/filters, scrolling records; summary → expandable details → copy                                                                                                                                                                                                                                                                                                                                                    | Event ID, specific operation, safe reason, IPC action/panel kind/generation/duration; exclude request bodies, file content and credentials                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| History: `features/history/HistoryPage.tsx`, `history.css`                                                                                                                                        | Shared search and status above the scrollable command list. Commands wrap and timestamps move below commands in narrow panels.                                                                                                                                                                                                                                                                                                 | Run and Delete remain visible. Click or activate the command with the keyboard to insert it. Double-click the command or activate Run to execute it. Loading, empty history, no matches and read errors have distinct feedback. Retry returns focus to search. An ended session releases history listeners and hides commands.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Monitor/processes: `features/monitor/MonitorPage.tsx`, `ProcessesPage.tsx`, `processes.css`                                                                                                       | Peer session panels for monitoring/processes, each reusing its existing content and aligned values                                                                                                                                                                                                                                                                                                                             | Refresh in heading; explicit confirmation for destructive process actions; disconnected is not zero data                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Settings: `features/settings/SettingsPage.tsx`, `components/KeyboardShortcutsView.tsx`, `components/ShortcutSearchToolbar.tsx`, `fontSettings.css`, `settingsProfiles.css`, `storageSettings.css` | Section → subgroup → setting; Plugins → management partitions and plugin names (level 2) → groups (level 3); sidebar clicks expand and reveal deferred destinations in the local body, including repeat clicks; General selects navigation depth 1/2/3/full, default 2; navigation width is keyboard/pointer adjustable; the search toolbar opens a unique settings JSON editor tab; narrow navigation retains section entries | Shared Field/SwitchRow/Select, associated validation; keyboard-shortcut search keeps IME preedit local, records exact chords without executing or changing bindings, preserves menu filters, and cancels recording on Escape/Tab/blur; sections, search and forms fill the available body width without page-level fixed caps; JSON opens focus the existing editor across native windows, with shared undo/save shortcuts and dirty-close confirmation; JSON groups all built-in preferences in an explicit tree, preserves atomic object-valued leaves and literal map IDs, accepts non-overlapping legacy drafts and rewrites successful saves to the tree, rejects unknown paths and duplicate aliases, and compares edited baseline values inside the settings owner while retaining rejected drafts; ten application languages use native names in the language selector, including both Chinese writing systems; consistent action hierarchy for fonts/profiles/storage                                                                                                                                                                                                                                                                          |
| Application security: `features/security/SecuritySettings.tsx`, `SecurityBoundary.tsx`, `security.css`                                                                                            | Credential-mode radio choices → verified migration; optional application protection → unlock policy, TOTP and recovery; preset/custom parameters share NumericChoice                                                                                                                                                                                                                                                           | Protection and TOTP default off; custom values reveal bounded inputs and units; staged recovery/backup material requires save confirmation; lock covers every window while retaining mounted workspaces; Settings renders the same security controls in main and satellite windows; locked satellites open the main unlock screen; narrow forms stack and actions wrap; errors and retired-key cleanup remain visible                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | TOTP parameters and backup count appear in the TOTP group; key protection reports completion; recovery codes use a multiline field. |
| Known hosts: `features/settings/KnownHostsPage.tsx`, `KnownHostsList.tsx`                                                                                                                         | Readable host identity/fingerprint grouping, selectable text                                                                                                                                                                                                                                                                                                                                                                   | Refresh near heading; search and list fill the body width; forget/delete clearly destructive; loading differs from empty                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Plugins/list/detail/config/tools/views: `features/plugins/PluginsSection.tsx`, `PluginDetailPage.tsx`, `configuration/components/configuration.css`                                               | List → detail → configuration groups; explicit runtime/permission/enablement state                                                                         | Manifest localization updates configuration navigation, labels and search on locale changes while preserving drafts. Install/enable-disable/grants separate from config save; plugin commands and views start their runtime on first use; editor-only Node plugins without syntax contributions are reaped after 30 seconds without requests; syntax providers stay resident and recover unchanged documents/previews on focus or visibility restoration; runtime restoration remembers the previous non-editor activation set; catalogue refresh shows a spinner and live status, then reports success or failure; failed catalogues keep inline diagnostics and retry; active market installs expose cancellation in integrated and floating lists, with a disabled cancelling state until completion; installed/market/update rows expose enable/disable for installed packages; compact row actions use shared small-button geometry in one wrapping group with consistent spacing and at most one available primary action; search qualifiers remain visible and offer fixed field/value completion; disabled plugins expose enable and uninstall but no runtime or contribution actions; shared controls; lists, details, tools and configuration fill the body without page-level fixed widths; long-form/chat reading measures may remain; diagnostics on failure; visible consent risks |
| Shared mounts: `features/plugins/mounts/components/LegacyMountRow.tsx`                                                                                                                            | Legacy paths, destination group and adoption action                                                                                                                                                                                                                                                                                                                                                                            | Wrap long paths and keep the selected group and action within narrow panels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Trusted plugin component view: `features/plugins/PluginComponentView.tsx`, `lib/extensions/runtime/views/ShadowPluginView.tsx`                                                                    | Per-view Shadow Root by default; declared CSS stays in that root; `isolation: "none"` is compatibility-only                                                                                                                                                                                                                                                                                                                    | Preserve theme variables, focus, keyboard interaction, lifecycle and provider contexts; prevent style leakage; Shadow DOM is not a security boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Plugin views/recovery: `features/plugins/PluginViewPage.tsx`, `recovery/components/recovery.css`, `components/layout/ProviderSurface.tsx`                                                         | Host panel hierarchy; recovery summary and details                                                                                                                                                                                                                                                                                                                                                                             | Distinct loading/unavailable/retired/recovery failure; moving does not restart plugin or discard draft                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Plugin sidebars (`features/plugins/components/PluginSidebarPanel.tsx`)                                                                                                                            | Existing panel header and padding, status, wrapping shared diagnostics and a small action button for narrow panels                                                                                                                                                                                                                                                                                                             | Hidden restored panels defer activation until visible. Contribution activation shares bounded recovery and preserves explicit stops across snapshots, hiding and moves. Stopped and failed states offer translated Start or Retry, disabled during pending operations. Disabled plugins offer no runtime action.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Workspace pages: `components/layout/panes/TabContent.tsx`                                                                                                                                         | Active page bundles load on first use; each page mounts when first visible and remains owned while hidden or moved                                                                                                                                                                                                                                                                                                             | Restored inactive terminals, editors, previews and plugin views defer page initialization; activating a tab preserves the same page instance when it is hidden, split, floated or moved                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Welcome/about: `features/welcome/WelcomePage.tsx`, `features/about/AboutPageView.tsx`                                                                                                             | Brand and main entry first, muted secondary information                                                                                                                                                                                                                                                                                                                                                                        | Discoverable connect/import with ordered SSH identity paths and agent policy. About entries route to Settings → About; nonshrinking cards with 16px gaps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Command palette: `features/quickAccess/components/QuickAccessDialog.tsx`, `features/settings/keyboard/shortcuts.css`                                                                              | Fixed-height search row → mode hint/scope → scrolling results                                                                                                                                                                                                                                                                                                                                                                  | Search row stays 40px tall as typing changes results; input, clear and filter controls fit inside dialog margins at wide/narrow/short sizes in both themes; host actions share the host list’s saved, discovered, source and plugin filters. Arrow keys, Enter, Escape and focus restoration remain usable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Search/menus/dialogs/notices: `components/ui/`, `components/layout/HostSearch.tsx`                                                                                                                | Shared controls, focus, disabled state, continuous corners and portal overlays                                                                                                                                                                                                                                                                                                                                                 | Keyboard/touch/Escape ordering; dialogs stay centered inside narrow and short viewports, wrap long titles and footer actions, and keep the body independently scrollable; help avoids scroll clipping; notifications expand/copy the same diagnostic                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Select: `components/ui/form/Select.tsx`                                                                                                                                                           | Trigger, listbox and optional footer action                                                                                                                                                                                                                                                                                                                                                                                    | Constrain long labels to the viewport and keep the highlighted option in view above or below the trigger. Fullscreen popups belong to the fullscreen element containing their trigger and retain pointer and keyboard selection. Fullscreen transitions dismiss an open popup, restore accessible trigger focus from the popup or a browser reset, and preserve intentional focus moves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Adjacent host folders share contiguous row spacing in both comfortable and compact density. Folder sections do not add section margins between sibling folders. Expanded children keep their hierarchy lines and keyboard disclosure.

Command category details and completion labels follow the current application language without a category prefix. Category presets insert the published English `@category:` values, including quoted `"Port Forwarding"`. Private search metadata preserves English raw and quoted searches and also matches the current localized category.

Shared search fields scroll highlighted filter values with the caret, including after a command palette mode prefix. While an input method composes text, only the native input displays the query. Highlighting resumes at the same horizontal position when composition ends.

Settings search opens matching installed plugin disclosures automatically. Direct matches
on plugin names or IDs precede matches in descriptive text. A plugin without
declared settings shows its name, ID and empty-settings explanation as one result.
Click the disclosure heading to collapse or reopen it. For plugins with settings,
the result count reflects matching fields.

The marketplace lists installed plugins first, including disabled ones. It matches both plugin ID and source before pagination and keeps catalogue order within each group. Installing or removing a plugin updates integrated and floating lists.

When a marketplace detail conflicts with an installed package's source, including a local ZIP installation, it offers a direct action to open the installed plugin's details. Those details show the installed package identity and retain enablement and confirmed uninstall controls; the conflicting catalogue cannot install, update or run that package.

Marketplace search declares its fields and finite values once. The same declaration drives parsing, the field menu, value completion and value-only highlighting. Dynamic high-cardinality tags remain manually enterable through `@tag:` or selectable from a result card.

The shared filter completion list opens above or below the search field within the window. Long labels wrap, arrow keys reveal the active option, and resizing keeps it in view. Focus stays in the input while choosing a suggestion.

## Connection methods

Welcome and the command palette open `features/connect/methods/ConnectionMethodsDialog.tsx`
in the main window. Arrow keys move through the method radio group. SSH opens the saved
host prompt or host editor. The other methods show a host and port or detected serial
device and baud rate, the required client and a visible TELNET warning where applicable.
Choices and footer actions wrap. Fields stack in narrow dialogs. Refresh repeats discovery
and clears device selection. Loading, missing client, no devices, invalid input and
startup failure have distinct states. External-client launches disable dismissal until the
handoff settles, and the client owns its window and disconnect action. VNC and RDP default
to embedded workspace desktops and offer explicit switches to their configured external clients.
SSH always uses the built-in client, including one-time endpoints.

## External connection client settings

Settings → Network & proxies → External connection clients
(`features/settings/components/ConnectionClientsView.tsx`) lists VNC, TELNET, RDP and serial clients. SSH uses the built-in client.
Each row shows detection status, executable path and installation source above shared
actions for choosing an executable, restoring automatic detection, installing or opening
the official guide, and checking again. Paths, sources and actions wrap in narrow panels.
Rechecking replaces the previous status with progress. Failures and invalid selections
show an icon and reason in the affected row. Retrying one protocol preserves other rows'
errors. The native chooser keeps paths local. Installation and guide requests require
confirmation and show distinct results. Cancellation shows no success message.
Independent Settings windows dispatch only the closed method and action through
the current main-owner lease.

SSH, RDP, VNC, Telnet and serial share a read-only Host details page. Previewing a host
does not inspect its desktop profile, retrieve credentials or probe the endpoint. Edit switches the same tab into a host editor. New hosts and copies of external hosts use this editor and create nothing until saved. Show the protocol and endpoint once in the heading. Keep Favorite beside the title, expose Connect, Files and Edit, and put Monitor, Processes, Duplicate and Delete in More. RDP advanced settings and SSH routes open the corresponding section directly.
Keep connection and authentication visible, with expandable protocol and organization sections. Use two columns when wide and one when narrow. Keep Cancel, Save and the Save and connect menu in a fixed header. Changing hosts preserves the editor tab. Mark dirty tabs and confirm before discarding on cancel, close or exit. Editing returns to main and drafts stay out of workspace records.
Connect starts the session. A saved RDP host prompts for missing credentials in a dialog
and keeps certificate review in the session tab. Cancelling or disconnecting returns to
the host details in the same slot or reuses open details. On restart, saved desktop tabs
restore as host details. Errors use shared notifications.

TELNET and serial clients own their external windows and disconnect actions. VNC and RDP
default to embedded desktops in workspace tabs. RDP uses `features/rdp/RdpDesktopPage.tsx`.
Detached RDP tabs use the localized RDP label while metadata loads, then the same
`host:port` endpoint title and monitor icon as main tabs, including bracketed IPv6.
Titles follow the current native view and are cleared when it moves away or closes.
The toolbar and connection progress share the tab title's endpoint formatter, including
IPv6 brackets. Toolbar fallback values and partially edited endpoint strings are preserved.
The one-time endpoint/login form,
connecting/cancel, reconnecting/cancel, connected canvas, disconnect, error and certificate-review states
remain available in narrow split panels. Certificate review shows native endpoint
and fingerprints before authentication, using a credential-free TLS preflight. Approval continues the pending login without another password entry. The hidden
keyboard textarea supports composition and paste, while the canvas maps scaled mouse
coordinates. Focus loss releases input. Hidden tabs suspend paint/resize while keeping
the native session. An explicit switch can launch the configured external RDP client instead.
An active visible desktop uses the shared lower-right notification to offer
reconnection at a pending resolution. Recovery, hiding or retiring the view clears it.
Connected toolbars show a localized `Ctrl+Alt+Home` return hint associated with remote
keyboard input for assistive technology. From that input, the shortcut focuses the
local toolbar with a visible outline and releases held input through blur. The next
Tab reaches its first control. Fullscreen is preserved. Tab, Shift+Tab and Escape
remain remote input, and IME composition and AltGraph bypass the return shortcut.
The compact endpoint/status group and hint share a row when they fit. The hint
wraps below for narrow or long-content toolbars and occupies no canvas space.
The toolbar offers fixed desktop resolutions, a validated custom width and height, or window following, Ctrl+Alt+Del, full screen with `Ctrl+Alt+Enter` and an explicit exit button, and disconnect. Target, status and actions share one row when space permits. The resolution selector reserves a readable width, long addresses truncate, and narrow panels wrap actions while keeping status and buttons visible. The host editor includes Advanced RDP settings before connecting. The session toolbar keeps the action available during a session, in fullscreen and for one-time endpoints. Restore defaults edits the draft. Save applies display, cursor and shortcut changes live and offers immediate or deferred reconnect for negotiated options. Shared notifications carry errors while certificate review stays in the tab. These settings are serialized through `rdp_connect`; passwords remain in the vault/private transport. Toolbar resolution changes and advanced settings apply to the current tab by default. Only an exact saved destination and domain can offer Save as host defaults. One-time connections cannot persist settings. Normal close and Close others release the desktop.

The first saved-profile read waits for an active, visible native owner. Password,
domain and Remember controls wait for initial hydration. Returning to the same
mounted page preserves these drafts without reloading the profile. A saved identity
or vault security change invalidates the loaded profile. Moving a hydrated login
to another native window preserves its password, including an intentional empty
value, domain, Remember choice, display and advanced options. An unhydrated source
still loads its saved profile after destination ownership commits. A failed private
draft restore during staging blocks readiness and login so the source can retain its draft.
An already-owned view restoring an outdated checkpoint keeps nonsecret edits, clears
its password and allows manual reentry without initial saved-profile autofill.

Submitting Connect with Remember password off forgets the prior vault password
for the exact saved RDP identity and leaves host settings unchanged. A temporary
change of login domain never reads, replaces or forgets the original password.
The entered password authenticates that login and remains available for
in-memory transport recovery. Option-only updates preserve the saved password.
Turning Remember password on saves a password only when Connect is submitted.

Unexpected transport loss after a desktop frame shows localized reconnect status
and the current attempt out of three. Cancel stays keyboard accessible in main,
moved and fullscreen views. Recovery preserves fullscreen with its explicit exit
action. The old canvas is removed and fresh frames rebuild the desktop after
reauthentication. Failed recovery allows manual retry. Cancelling returns to
host details for saved hosts and to the login draft for temporary connections.
A certificate change asks for a fresh login and certificate review.

Fullscreen belongs to this page and is released when its connection ends, fails,
becomes inactive or hidden, or the page unmounts. `Ctrl+Alt+Enter` consumes its Enter
press and release within the page while preserving ordinary remote input and
modifier releases. A rejected exit keeps the explicit exit action available for retry.

## Embedded VNC desktop

Saved VNC hosts and Connection methods open `features/vnc/VncDesktopPage.tsx` in
a workspace tab. Saved hosts load their vault password and fit preference and connect automatically; one-time endpoints use a responsive credentials form. Successful authentication can remember a password in the vault. Server-key approval remains explicit and applies only to that connection.
The login form pairs Host/Port and Username/Password in two aligned rows and stacks
them in narrow panels. Optional target and Remember password follow the credentials,
with the transport warning visible. One-time endpoints and protocol challenges keep Connect in the form. Idle and disconnected
viewports use the panel background while remaining mounted and measurable for noVNC.
Connected desktops retain their canvas rendering and black viewport background.
The wrapping toolbar provides status, fit, Ctrl+Alt+Del and disconnect. Fit applies
to the session immediately. On a connected saved host, a changed fit preference
can be saved explicitly as the host default. Loading,
authentication challenge, server fingerprint confirmation, connection failure and
disconnected states are distinct. noVNC owns protocol negotiation, framebuffer
decoding and input. The main-window TCP adapter bounds reads, queued writes and
session count, and fences stale operations by generation. A reservation returns
the generation before TCP setup so cancellation can retire a pending dial.
Inactive or hidden
surfaces stop forwarding input while retaining the connection. Closing or locking
closes the transport. Security generation changes also clear credential drafts
and pending server approval, including a lock/unlock between status refreshes.
Local floating panes retain the same main-document DOM portal and noVNC owner.
The tab title and retained endpoint update from the submitted transport destination only
when the current noVNC client connects successfully. Pending, failed and retired attempts
leave them intact. Saved-host association survives only for the same submitted identity
while it still matches the saved host. This update does not start another connection.
Workspace snapshots retain only host and port and restore a disconnected login form.
Browser acceptance exercises a fragmented RFB fixture in wide/narrow, light/dark scenes
and checks rendered pixels, returned input and German credential-failure forms.
Saved-login scenes use a visible inactive pane with an empty profile to check field
grouping and native tab order without automatically connecting or loading credentials.
Native loopback tests cover the
TCP transport separately. Live-server native interoperability remains external
acceptance.

### Application icon selection

Settings → Appearance exposes `ApplicationIconSetting` through the shared preference row,
with installed plugin groups, a built-in option and a retained unavailable selection. The
plugin detail page exposes the same selection for that plugin. Previews use the validated
PNG resource endpoint. Selecting an icon updates the native main window, tray, macOS Dock,
renderer favicon and in-app branding. Narrow settings layouts keep the select control and
long plugin names inside the body width. Disabled, removed or invalid resources use the
built-in icon without clearing the stored selection.

## Shortcut preview

Settings → Keyboard Shortcuts places `components/ShortcutInspector.tsx` between
search controls and the list. Its disclosure follows the current search or
recording. Each binding has a separate preview button that focuses the disclosure
while the key itself still opens the editor. Shortcut, focus and applicable window
selectors wrap into a single column in narrow panels. The result announces
original key handling, ordered commands, priority, propagation, skips and unknown
runtime conditions. Empty choices, unbound chords and remote desktop input are
distinct states. Main and detached Settings render the same owner projection.
The preview uses all definitions and active rules without invoking actions,
sending keyboard events or opening plugin runtimes. Detached file and terminal
scenarios cover view-local providers only.

## Settings navigation depth

General exposes `settingsNavigationDepth` with string values `1`, `2`, `3` and
`full`, defaulting to `2` for new and legacy settings. One shared navigation tree
and renderer structurally prune all section, preference-group and plugin branches.
Sections are level 1. Plugin names and management partitions are level 2, plugin
configuration groups are level 3, and nested management targets retain their true
levels. The closest visible ancestor is the sole active navigation entry when a
selected destination exceeds the depth. Content and configuration selection remain
accessible through the body and search at every depth. Changing depth or locale
retains the selected destination and dirty configuration draft. Revealed navigation
entries use localized labels and preserve repeated local scrolling.

This host-owned UI presentation preference persists through native Settings, JSON
editing and native portable profiles. Legacy native profiles use depth `2`. Settings
windows consume the same projection and preference command. Public plugin preferences,
public profiles and local CLI preferences v1 exclude the field. Public profile
replacement preserves the saved depth and activation preserves the current depth.

<a id="rule-settings-navigation-depth"></a>

> !rule-id `settings-navigation-depth`
>
> Persist navigation depth with default 2, structurally prune the shared tree, keep plugin and management entries at level 2 and configuration groups at level 3, and highlight the closest visible active ancestor while retaining deep content.
>
> - !check [web-tests](../../../../tests/features/settings/SettingsPageView.test.tsx)
>   - !case `defaults to two levels and keeps deep content available with one navigation level`
>   - !case `places plugins and management at level two and restores the closest visible active ancestor`
>   - !case `edits all four navigation depth choices through the General preference owner`
> - !check [web-tests](../../../../tests/features/settings/runtime/SettingsPluginNavigation.test.tsx)
>   - !case `retains localized deferred destinations and drafts across navigation depth changes`
> - !check [web-tests](../../../../tests/features/settings/components/SettingsNavigation.test.tsx)
>   - !case `prunes every depth to mounted focus targets and highlights the closest ancestor`
> - !check [web-tests](../../../../tests/features/settings/window/SettingsWindowContent.test.tsx)
>   - !case `projects navigation depth and routes its window edit through the exact owner`
> - !check [rust-tests](../../../../src-tauri/src/db/settings/tests.rs)
>   - !case `settings_navigation_depth_defaults_sanitizes_and_survives_restart`
> - !check [rust-tests](../../../../src-tauri/src/settings_profiles/tests.rs)
>   - !case `settings_navigation_depth_profiles_round_trip_and_legacy_defaults`
> - !check [rust-tests](../../../../src-tauri/src/services/settings/preferences/tests.rs)
>   - !case `settings_navigation_depth_is_host_owned_and_public_profiles_preserve_it`
> - !check [ci-tests](../../../../scripts/ci/contracts/profile-content.test.mjs)
>   - !case `public preference schema keeps host navigation depth outside profile values`

<a id="rule-editor-toolbar-choices"></a>

> !rule-id `editor-toolbar-choices`
>
> Offer Markdown modes through one icon-triggered radio menu with text choices and exactly one selected mode. Describe editor toolbar icons with delayed hover and focus-accessible help, preserve Escape ordering and retain the editor buffer across mode switches.
>
> - !check [web-tests](../../../../tests/features/editor/components/EditorPreview.test.tsx)
>   - !case `shows exactly one selected text-labelled choice and changes modes`
>   - !case `supports keyboard selection and Escape without changing the current choice`
>   - !case `describes the icon and current mode after delayed hover and on focus`
> - !check [web-tests](../../../../tests/features/editor/components/EditorPage.formatting.test.tsx)
>   - !case `uses labelled icon actions with delayed hover help, including disabled actions`
>   - !case `previews the whole draft, updates beside edits, and preserves the editor and undo state`

<a id="rule-marketplace-install-cancellation"></a>

> !rule-id `marketplace-install-cancellation`
>
> Active marketplace installations expose cancellation in integrated and floating lists, disable repeated cancellation, and reject stale task identities after retry.
>
> - !check [web-tests](../../../../tests/features/plugins/components/PluginsSection.test.tsx)
>   - !case `offers cancellation directly on a marketplace row while installation is active`
> - !check [web-tests](../../../../tests/features/plugins/components/PluginListWindow.test.tsx)
>   - !case `relays installation cancellation from a floating list and reflects its pending state`
>   - !case `rejects cancellation from an earlier installation after a retry starts`

<a id="rule-proxy-route-editor-title"></a>

> !rule-id `proxy-route-editor-title`
>
> Distinguish the add and edit actions in the proxy route editor heading.
>
> - !check [web-tests](../../../../tests/features/forwarding/components/proxy.test.tsx)
>   - !case `saves independent proxy port switches and displays enabled runtime endpoints`
>   - !case `edits a legacy proxy route into a port list and preserves requested ports`

<a id="rule-host-row-activation"></a>

> !rule-id `host-row-activation`
>
> Connect on a host-row double click only when the consecutive clicks land on the same row; clicks across rows remain separate selections in tree and table views.
>
> - !check [web-tests](../../../../tests/components/layout/hosts/HostTree.test.tsx)
>   - !case `treats rapid clicks on different hosts as separate selections in tree view`
>   - !case `treats rapid clicks on different hosts as separate selections in table view`

<a id="rule-host-detail-heading-flow"></a>

> !rule-id `host-detail-heading-flow`
>
> Keep the host identity and actions as separate wrapping groups, wrap long identity text and keep each heading action available.
>
> - !check [web-tests](../../../../tests/features/hosts/HostDetailPage.test.tsx)
>   - !case `lets the host identity and actions reflow without hiding buttons`
>   - !case `renders the complete production metadata and injected sections, routing all effects explicitly`
>   - !case `preserves discovery-host restrictions and offers an explicit saved copy`

## Manual backup

The cloud action in the Settings profile toolbar opens `features/settings/profiles/BackupDialog.tsx`
in both main and detached Settings. Choose applied settings or all saved host configuration,
then WebDAV or S3. The two-column form stacks in narrow dialogs and footer actions wrap.
Keep credentials and the passphrase in the current dialog and private native IPC only.
Review reads one object and displays its timestamp and scope-specific differences or counts.
Missing objects require passphrase confirmation. Overwrites and settings replacement require
explicit confirmation. Host restore continues in the main host import preview with no commit
until selection and conflict review. Pending work locks controls and shows progress. Inline
warnings distinguish stale data, unavailable validators, decryption failure and uncertain writes.

## Change and acceptance record

2026-12-11: replaced the fixed Ready indicator with a shared request-activity lifecycle for startup,
plugin listing, marketplace requests, host loading and SSH connections. Tests verify completion,
overlap and rejection cleanup; native-window visual acceptance remains required.
2026-12-11: the activity-bar Settings entry opens a shortcut menu for Command Palette, Settings,
Extensions, Keyboard Shortcuts, Tasks, Themes and Check for Updates. Available shortcuts reflect
the user's current bindings.

2026-12-09: Marketplace filters now show visible query qualifiers, fixed field/value completion and enabled/disabled choices. Catalogue tags are not enumerated; tests verify dynamic tag values do not appear in menus or suggestions.

2026-12-05: added persisted plugin enablement, installed-list status filtering and row/detail controls; disabling removes runtime and contribution actions until re-enabled. Synthetic component tests cover filtering and action relay; native runtime acceptance remains required.
2026-12-04: audited fixed widths page by page and removed page-level caps from port forwarding, SOCKS5, plugin configuration, Settings, plugin lists/tools/views, known hosts and usage habits, leaving width to container grids and the page body; documented the limited cases where width caps remain valid.
2026-11-25: aligned forwarding and SOCKS5 heading tools/borders, prevented host detail card shrink,
introduced default fluid host columns while preserving explicit widths, removed pinned-name occlusion,
and checked native ownership for editor reads racing a transfer commit. Generated export passwords
now use a separate save confirmation; direct and dependent import conflicts are highlighted. Future changes must consider
main/satellite, wide/narrow, light/dark and empty/populated/failed states. Record checks actually
performed; do not imply unperformed cross-platform acceptance.

<a id="rule-marketplace-filter-completion"></a>

> !rule-id `marketplace-filter-completion`
>
> All built-in SearchField filters keep recognized query qualifiers visible and offer completion for declared fields and bounded values. Never enumerate high-cardinality metadata such as marketplace tags into filter UI.
>
> - !check [web-tests](../../../../tests/features/plugins/components/PluginListWindow.test.tsx)
>   - !case `offers fixed search fields and values without loading catalogue tag values`
>   - !case `filters installed plugins by enablement and relays an enable action`
> - !check [web-tests](../../../../tests/components/ui/form/SearchField.test.tsx)
>   - !case `offers shared field and bounded value completions while excluding dynamic tags`
> - !check [web-tests](../../../../tests/components/layout/CommandPalette.test.tsx)
>   - !case `keeps explicit host mode and requires typing dynamic tag values`
>
> !manual-reason JSDOM assertions cannot verify OS font metrics, caret alignment, theme contrast or popover placement at real panel widths.
>
> !manual-acceptance Inspect the marketplace search at wide and narrow widths in light and dark themes; confirm qualifier highlighting stays aligned with the caret, completion remains keyboard usable, and no dynamic tag values appear in the filter menu or suggestions.

## Activity bar icons

Right-click the activity bar or press Shift+F10 on a button to choose which built-in views, plugin views, Quick Access and Settings icons appear. Hiding an icon leaves its panel, tab and sessions intact. If all icons are hidden, the remaining menu button can restore any of them. Restore icons also clears preferences for absent plugins.

## Usage habit management

Settings → Usage habits: `features/settings/components/HabitsSettingsView.tsx`. Content fills the Settings body; use the section heading, save status, descriptive category checkbox cards and a footer action toolbar. Wrap actions at narrow widths and scroll tall content. Keep errors and reset consequences visible; explicitly review selected categories before resetting. Background tasks default to the bottom right; status entry opens reset this anchor, while other presentations retain user geometry. See [User habits](user-habits.md) for category, upgrade retention and reset rules.

## Remote folder favorites

The star beside the file path is available when the selected source is connected
to a matching saved SSH host. A filled star marks the displayed folder as a
favorite. The same menu works in the breadcrumb and path-input states, including
in independent windows. It offers the current-folder action, a removal list and
direct navigation. Failed navigation uses the file listing error state, and the
removal list remains available. The star and recent-folders buttons keep their
width at narrow sizes. Long menu labels wrap and the menu scrolls within the
window. Arrow keys move focus, Enter activates a choice and Escape dismisses the
menu while preserving any unsubmitted path draft.
## Loading code and Markdown previews

Each window loads CodeMirror and Markdown independently on first use. Concurrent requests share the renderer import. A loading indicator holds panel handoff until the content mounts and the read-only editor restores its selection. Retry loads the failed renderer again while retaining the original file read. Settings links continue through the window's own external-link action.

## File panel directory tree

The tree button beside each path bar toggles a directory tree alongside details or columns.
At pane widths up to 520 px it sits above the list. Expand with the chevron, Space or Right,
collapse with Left, and click a name or press Enter to navigate. Up, Down, Home and End move
focus. Escape returns to the file list. Loading, empty folders and errors with retry appear
under the affected row. The tree follows the current path independently of list filters.

## 2026-11-27 acceptance fix conventions

Expanded host trees show hierarchy lines; floating tab-strip blank space supports dragging. Forwarding
and SOCKS5 groups use headings and indented bodies with hierarchy lines; narrow toolbars wrap. Host
duplication sits at the top right with confirmation; monitor/process entries sit beside files. Hidden
process pages suspend sampling, and session closure uses ordinary-consumer cleanup rules.
A missing session shows the ended-session state without acquiring a process sampler.

Settings support custom values and real duration/size/rate units with matching frontend/backend ranges.
Unitless counts such as concurrent segments and SFTP requests per segment show custom inputs without
unit selectors. Font previews compare Latin/CJK grids on separate lines. Field/SwitchRow, plugin security switches, approved grants
and recovery disclosures use shared spacing and hierarchy lines. Conflict dialogs omit repeated prose
while retaining the actual conflict/actions. Plugin tags align with descriptions; details show known
permissions/contributions and view launchers sit beside top actions. History clicks insert commands;
double clicks execute them.

Transfers show rolling speed, average speed since the observation baseline and separate ETAs. Resume
retains the average baseline; a restart starts a new observation. Update settings offer independent
official history by channel with retry, even without an available update. Arbitrary historical-version
installation is not offered.

The status bar highlights an available upgrade with a filled button, an up arrow and
the target version beside the installed version. The fill follows the configured accent
unless `colors.updateAvailable` overrides it. Use the same fill and contrasting foreground
for the Appearance sample, including when the status bar has a custom palette. Success
indicators use `colors.success` independently. The tooltip and accessible name identify
the available version. Click or press Enter to open Updates in Settings. Skipped versions
and results for a different channel or source stay hidden.

After an explicit check in Settings, an older latest official release can appear as a rollback
with the installed and target versions, target release notes and a visible backup/data compatibility
warning. Installation requires a separate confirmation with Cancel focused by default. Each
confirmation is bound to one check and version and is discarded on a recheck or selection change.
The same flow works in detached Settings. Background and preference-triggered checks, the bounded
Atom fallback and custom sources only offer upgrades. Rollbacks have no status-bar notification or
Skip action. Platforms without in-app installation open the target's official release page.

This round uses synthetic browser scenes with production components and automated tests. Physical
native-window dragging, real remote sampling, Windows/Linux and final installers require separate
acceptance. See [UI controls](ui-controls.md) for the shared conventions.

### Process pagination and height

The process page passes bounded flex height to the table viewport. Its footer provides first/previous/next/last navigation, direct page entry and 25/50/100/200 rows per page. Search and sorting reset to page one; size changes retain the page containing the current first row, and shrinking samples clamp the page. Controls wrap at narrow widths; very short windows allow container scrolling. Selection details and expanded metric help have bounded heights. Providers share the same native entries surface.

### Process actions and performance details

Process rows share the application context menu and Shift+F10: details, remote file location, stop and stop tree. Destructive actions require confirmation and identity revalidation. Run new task sits next to stop; its form retains command/directory input and displays errors or launch PID. Monitor page and panel share token-based detail cards, muted labels, monospace readings, wrapping device information and adaptive columns. Logical CPUs use a bounded scrolling grid, collapsed by default above 32 processors. Narrow/short panels scroll vertically. Missing values use em dashes with source limitations explained. Presentation changes reuse existing history and sampling.

Background tasks and Output share full-height rectangular status button dimensions, typography, adjacent spacing, hover, expanded and keyboard focus states. Running, paused, attention and aggregate progress enhance the same button without introducing a separate button style.

Task groups and transfer rows use a centered 14px chevron. The same icon turns from right to down when expanded. Skipped link counts wrap with the progress summary, keeping retry and removal controls accessible in narrow panels. The removed group starts collapsed and keeps the recovery paths available.

The retired monitoring inspector is no longer mounted, sampled or allocated width. Its status, settings and command entries are removed; performance and processes use their dedicated session pages/panels. Monitoring shows the ended-session state when its session is missing. Legacy preference fields and the Inspector extension slot remain compatible without restoring the old inspector. Compact Windows chrome reserves window controls in the rightmost workspace pane.

Task entry points determine presentation: the activity bar toggles the sidebar panel, while the status entry (including its standalone button when the status bar is hidden) toggles a bottom-right popover. Neither inherits the other entry’s presentation preference. Each status open resets the bottom-right anchor, recovering old invalid coordinates; dragging and resizing remain available during that opening, with content and task ownership retained. A panel transferred to another native window still focuses its sole owner. Only visible floating frames may commit geometry; docked, hidden, background or zero-size measurements must never overwrite it.

Monitoring dashboard: keep each resource’s chart, current reading and hardware details in one card. Columns follow the panel container, not the window: below 640px use one column, otherwise a 12-column grid. Card bodies scroll independently; long device names, addresses and unavailable readings must not cause overflow. Normal mode shows business data; Edit layout reveals ordering, full/half width, reset and corner resize controls. Earlier/later buttons and arrow keys supplement drag ordering. Resize previews once per frame, saves on release and rolls back on Escape or interruption. Store a versioned layout per host and clear it with panel habits. Layout changes retain sampling, chart DOM and history.

The monitor toolbar shows the sampling state, latest successful time, sample count and rolling range. Keep pause, resume, refresh and monitoring settings accessible at narrow widths. Each SSH connection shares one native recorder. The active view alone requests bounded chart data. Background policy and open tabs control recording independently of rendering, including tray restoration. Gaps in history stay visible and range changes preserve retained samples.

## Recently ended SSH terminals

Connection details offers Reconnect on ended terminal rows whose saved SSH host still matches the original account and endpoint. The action stays disabled during connection setup. Direct connections use native destination review. When direct connection is off or authentication requires input, main owns the usual connection dialog. A successful connection opens a new terminal and preserves the ended record.

## Server overview

Open Server overview from the host panel or its view menu. Both docked and detached panels open the same main-window dialog. The search row counts saved SSH hosts and connected hosts. Title help explains the session scope. Each card shows the host, group, address and ordinary SSH session status. Long addresses can wrap after the username. Narrow footers group connection actions below the batch command. Short windows scroll the search row and cards together. Filtering clears the selection. A batch requires a second review of its destinations or the individual sessions to close.

Returning from the batch command editor to adjust the selection retains its unsent command in the current overview dialog only. Closing the overview clears it. After execution, returning selects only failed or stopped hosts and clears the draft. Editing a target invalidates its old selection. Retrying always requires fresh destination review and confirmation.

At most four hosts run concurrently. Stop skips queued hosts. A changed host or replaced session fails its own item. Dedicated forwarding, mount and proxy sessions stay open. New trust decisions or missing credentials require opening the individual connection. Returning to the overview selects unfinished and failed items for another review.

The Batch command action opens a command editor with the selected saved SSH hosts visible. Review shows the exact command and independently prepared host destinations and jump routes. Confirmation runs one noninteractive native SSH command per ready host. Each host keeps its own stdout, stderr, exit status, cancellation and error. Non-SSH, stale or untrusted targets fail individually. At most four commands run concurrently. Stop skips queued hosts and requests termination of active channels. Failed and stopped hosts require fresh connection review and confirmation before retry. Remote processes may outlive a closed SSH channel.

## Network connection test timings

Settings → Network & proxies → Test connection: `features/settings/components/NetworkConnectionTestView.tsx`.
Reuse themed cards, a responsive metric grid and monospace numbers. On port 443, primary timings, success
counts and quality colors all use three independent HTTPS requests; other ports explicitly show TCP/tunnel
setup. Failures never count as zero, zero spread shows 0 ms, and aggregate partial-success classification
takes precedence over the final sample. Keep the explanation visible and collapse to one column in narrow
panels. Invalidate old results when routes or measurement semantics change; never mix timing definitions.

Text selections invert the region foreground and background across ordinary text, syntax-highlighted editors and terminals. Inactive selections remain legible; do not use a low-contrast accent tint.

The remote file picker in `features/sftp/components/FileRemoteDialog.tsx` searches SSH profiles,
including legacy profiles without a protocol. With no eligible hosts it shows add-host guidance,
including in an RDP/VNC-only workspace. When a search excludes every eligible host it shows no
matches. The New host footer action remains available.

File-browser previews navigate the current pane’s visible sorted files, excluding folders. Arrow keys move between files; another Space closes the preview and held-key repeats do not close it. Closing Quick Look returns keyboard focus to the file browser without resetting its list scroll position. A docked preview follows single-file selection in its originating pane and reads only the current target. Its labelled **Edit text** and **Open in Quick Look** actions stay in the workspace tab bar rather than taking another header row; narrow panes collapse them to titled icons. Target changes release old tickets and discard late results. Inputs, buttons and media controls retain their keys; Shift+arrows still select text. The host owns navigation without expanding plugin read authority.

File-browser details draw one focus/drop frame on the fixed viewport, never an outline or shadow on scrolling content. Horizontal and vertical scrolling leave the frame in place. Column view marks the current column heading; row selection keeps its accent fill. Buttons and inputs retain their keyboard focus indicators.

Copy path uses the same editable spelling as the path field: remote Windows OpenSSH `/C:/…` loses the slash before the drive letter, while POSIX absolute paths stay intact. File operations retain canonical SFTP paths; never strip slashes globally from read, delete or rename targets.

Floating windows and splitters share pointer ownership: preview at most once per frame, synchronously apply release coordinates, then commit once without depending on a prior move or animation frame. A final WebView move reporting the primary button released completes the gesture. Escape, blur, pointer cancellation, capture interruption, hiding and unmounting still cancel and roll back. Resizing preserves content and connections without remounting.

System monitoring selects native remote collectors for Linux, Windows and macOS. Unknown or first-interval CPU/network/disk values render as unavailable with chart gaps; a failed core collector preserves the last successful dashboard and shows an error. Windows load average remains unavailable.

## Terminal tab aliases

The main tab context menu and the active tab's More menu open the same alias dialog.
Detached groups and floating panels expose it through More. Enter saves, Escape cancels,
and Reset returns to the current host name. The header keeps the real endpoint visible.
Quick access searches the alias and host name. Closing the tab drops its alias.

## Enhanced terminal clipboard

Settings → Terminal → Copy and paste contains the switch (on by default) and the remote
upload directory (default `/tmp/tunnelde-clipboard`). The path field and its actions share
the content width and wrap in narrow Settings panels. It can be configured while uploads
are off. Apply or Enter saves a valid path, Escape discards the draft, and Reset restores
the default. Invalid paths receive an inline error linked to the field. Docked and floating
Settings share the controls and preserve the draft when moved.

For clipboard attachments, terminal paste shortcuts, context-menu Paste and native paste
use the same SSH/SFTP flow. A paste uploads an image as PNG or up to 16 regular files
totaling at most 100 MiB. Each upload gets its own subdirectory and files stay on the SSH
host. The terminal shows upload
progress, completion or failure. After success it inserts shell-escaped remote paths
without submitting a command. If the terminal focus, session or input changed, it reports
the uploaded location and leaves the input untouched.

## Terminal command suggestions

Command suggestions are on by default under Settings → Terminal → Input. After a recognized prompt
and matching keyboard echo, the active terminal shows up to eight distinct matches beside the
cursor. It combines built-in commands and subcommands with the current host's last 100 saved
application history entries and recent remote Bash, Zsh or PowerShell PSReadLine history.
The existing authenticated SSH session performs a read-only, bounded collection. Bash and
Zsh reads cover at most 16 KiB per standard history file and discard the first partial line.
PowerShell uses the last 100 lines from each standard PSReadLine file and checks one preceding
line to recognize a continuation. Unsupported or denied
reads leave built-in and application suggestions available. Remote results remain in the
terminal view's memory. Only single-line commands up to 160 characters without control or
formatting characters qualify. Application history recording still requires separate opt-in.

Type more to narrow the list, use Up/Down to select a candidate, or Escape to dismiss it.
Plain Tab inserts the selected visible candidate's suffix without submitting the line.
Candidates complete one command or argument token at a time: `git ` offers `checkout`,
then `git checkout ` offers the next argument. Quoted and escaped spaces remain within
their argument. Duplicate historical tails do not occupy separate rows. The compact
list omits key hints; held arrow keys continue navigating without reaching shell history.
The shell handles these keys when suggestions are off or no match is visible.
Typing uses the collected candidates locally. Backspace, corrected unmatched input and
retyped whitespace recompute candidates after echo. Held Backspace tolerates delayed and
split erase echoes, then resumes suggestions once the current input is fully echoed.
Cursor movement, composition,
selection, alternate screens, resizing and moving a session dismiss suggestions.

## Terminal panel resize

The terminal page header (`features/terminal/TerminalPage.tsx`) is separate from the tab strip.
It wraps the font picker and session actions as the pane narrows. Fit the character grid to the
CSS-sized terminal surface in the same resize notification, before paint, so the grid never shows
the previous size under the reflowed header. The surface owns its inline size through CSS
containment; the previous xterm grid width must not become the page's intrinsic width and delay
header reflow across frames. Font and renderer preference changes remain frame-coalesced.

<a id="rule-terminal-live-resize"></a>

> !rule-id `terminal-live-resize`
>
> Fit the terminal grid before the resized page header paints, keep its stale intrinsic width out of page reflow, and keep preference changes frame-coalesced without reconnecting. Preserve renderer option identities across equal serialized preference snapshots so model refreshes do not clear the glyph renderer.
>
> - !check [web-tests](../../../../tests/features/terminal/components/settings.test.tsx)
>   - !case `fits the terminal grid in the resize notification before paint`
>   - !case `does not let xterm's previous intrinsic width delay the page header reflow`
>   - !case `coalesces font metrics and renderer layout work into a frame and cancels it on unmount`
>   - !case `preserves renderer options across equal preference snapshots and unrelated settings changes`

### Plugin security spacing

Settings → Plugins keeps a 12px layout gap between the security heading and its restricted-mode body. The switch row keeps its own vertical padding within the anchored wrapper, including narrow windows and localized labels.

<a id="rule-plugin-security-spacing"></a>

> !rule-id `plugin-security-spacing`
>
> Keep the security heading and restricted-mode body visibly separated with the complete production styles applied.
>
> - !check [web-tests](../../../../tests/features/plugins/components/SettingsSecurityViews.test.tsx)
>   - !case `keeps security heading separated from restricted mode with production styles`

### Application security in Settings windows

Settings → Security displays credential storage, migration, application protection,
TOTP and recovery controls in its current window. Native security requests use the
exact live, registered Settings lease, current document and captured unlock generation. Passwords, proofs and
setup replies travel directly to native IPC and stay outside action jobs, read
models and transfer capsules. Active operations and private drafts hold presentation
readiness until completion or clearing. The locked satellite's Open main window
action shows the main unlock screen, and failures appear beside the action.

<a id="rule-settings-security-window"></a>

> !rule-id `settings-security-window`
>
> Render operational application security inside the current Settings window with exact native ownership and document-local secrets.
>
> - !check [web-tests](../../../../tests/features/settings/window/SettingsWindowContent.test.tsx)
>   - !case `renders and operates application security directly in the floating Settings section`
> - !check [web-tests](../../../../tests/features/settings/window/SettingsWindowAdapter.test.ts)
>   - !case `sends security proofs directly to native only for the exact live Settings lease`
> - !check [web-tests](../../../../tests/features/security/SecuritySettings.test.tsx)
>   - !case `keeps password drafts and recovery setup local while blocking presentation capture`
>   - !case `runs credential-mode preview and migration from the displayed security page`
>   - !case `surfaces native failures beside the security controls`
> - !check [web-tests](../../../../tests/features/security/SecurityBoundary.test.tsx)
>   - !case `opens main from a locked satellite and displays native failures`
> - !check [web-tests](../../../../tests/features/security/windowClient.test.ts)
>   - !case `keeps proofs and setup replies on direct native IPC and rejects disposed delivery`
> - !check [rust-tests](../../../../src-tauri/src/platform/panel_windows/settings_security/tests.rs)
>   - !case `security_effect_requires_live_registered_settings_and_exact_document`
>   - !case `admitted_security_effect_fences_moves_close_and_concurrent_operations_until_settled`
>   - !case `retired_settings_registration_cannot_admit_security_work`
> - !check [rust-tests](../../../../src-tauri/src/vault/secure/commands/worker_tests.rs)
>   - !case `cancelled_queued_security_worker_rejects_admission_and_action`
>   - !case `reloaded_document_rejects_security_action_at_actual_worker_admission`
>   - !case `cancelled_admitted_security_worker_retains_guard_until_blocking_action_settles`
> - !check [rust-tests](../../../../src-tauri/src/vault/secure/tests.rs)
>   - !case `captured_security_generation_expires_across_a_complete_lock_unlock_cycle`
>
> !manual-reason Component and ownership tests cannot establish native window focus or OS authentication prompt behavior.
>
> !manual-acceptance In an isolated native profile, operate security controls in docked and detached Settings, enable protection with save confirmation, lock every window and use Open main window to reach the visible main unlock screen. Verify native authentication ownership, narrow layouts and light/dark themes.

2026-12-14: Defer inactive workspace page initialization and load heavy page bundles on demand; start editor-only Node plugins for commands and reclaim them after 30 seconds idle; persist activation restoration; expose installed-plugin enable/disable controls in marketplace rows and remove separate runtime buttons.

### Saved host protocols

HostEditor selects SSH, RDP, VNC, Telnet or serial. SSH exposes keys, saved credentials and routes. RDP and VNC also save usernames and allow password entry directly in the editor. The same panel includes RDP domain and expandable Advanced settings or VNC Fit to view. Restore defaults changes only the advanced draft. Save commits all fields together for the next connection. Cancel discards the draft. Unread desktop settings block saving that protocol until a successful retry. Passwords go to the native vault, independently of the nonsecret host fields. Double click loads those credentials for the exact saved destination; changing protocol, address, port, username or RDP domain invalidates the old binding. Serial discovery can be refreshed and the native client validates the selected device again before handoff. Host search accepts `@protocol:rdp` and other protocol IDs. Older entries default to SSH.

In `features/hosts/editor/HostEditor.tsx`, protocol choices and the saved password action wrap on narrow screens. When editing a saved SSH host, the route must load before it can be edited or saved as SSH. A failed read shows the reason and Retry below the protocol choices. Switching away and back preserves this state and any loaded route edits. Other protocols can be saved independently. A warning explains that saving the switch clears the SSH route and unlinks the password and key file.

### Server load cards

Visible cards share the monitor sampler for one ordinary SSH session matching the saved username, host and port. IPv6 brackets added for display do not affect matching. CPU, memory, disk and load are unknown when disconnected, unsupported or stale. Cards distinguish the initial sample from a failure, which shows an error icon and reason. Filtering or closing releases the subscription.

Files, Monitor and Processes first attempt the requested connection directly. Only actual authentication or trust requirements open the connection prompt. Multi-host monitor actions await each prompt before proceeding to the next host. The private trust center lists SSH keys and RDP TLS exceptions separately, including when they share an endpoint; removal compares the displayed protocol and revision fields.

Server overview opens from an icon in the Hosts panel header as an integrated workbench panel. Column settings only configure the host view and columns. The overview reuses monitor dashboard ordering and resizing, persists host card layouts, and opens a host monitor by double-clicking its dashboard card. The overview body owns scrolling across cards. Hiding or moving the overview does not reconnect hosts; inactive content suspends sampling.

Settings → Network has nested destinations for the default route, proxy profiles, feature routes, plugin routes, connection test and external clients. Security has destinations for credential storage, app protection, authenticator settings and trusted hosts. Trusted hosts live in a default-collapsed table in Security with search/filter, refresh and revision-checked Forget; the activity bar no longer has a Trusted hosts button. Narrow tables scroll horizontally, and the same controls work in floating Settings. Forget confirmation wraps long host names and fingerprints within the dialog, with the reviewed identity on a separate line.

### Listening port owners

The shared process table displays TCP/UDP listening ports and supports `@port:` and `@protocol:` filters. Selecting a process shows its local endpoints, a port filter action and the existing identity-checked Stop confirmation. Missing collectors or permissions leave endpoints unknown. Windows process samples remain readable when followed by the system monitor section; Windows collectors use a compressed command and a 20-second request budget for cold CIM reads.

### Background task management

The task panel keeps its finished-task action and groups batch management under a
single wide menu so localized destructive labels remain readable and accessible.
Selection mode adds per-row checkboxes and contextual actions. Bulk removal and
permanent deletion use a confirmation dialog. Expanded transfer rows offer separate
source and target location actions that open their captured parent directory through
the shared file pane.


### File drop destinations

In the main and independent file browsers, the right third of the visible list,
including the divider, targets the directory shown in that pane or column. Its
label and border span the visible height below the header, even while the left
two thirds of a folder row highlight that folder. Each destination shows its own
availability. Files and empty list space target the current directory across
the full width. The split follows the visible area after scrolling or clipping.
Tree navigation, breadcrumbs, headers, scrollbars, busy listings, stale rows
and gaps awaiting virtual rows cannot receive drops.

The selected zone has a check and a highlighted border. The live status shows
the operation and destination path, keeping the end visible in narrow panes.
A prohibition icon and message identify unchanged or recursive destinations.
Same-filesystem drops move eligible items. Transfers between filesystems and
drops from the operating system copy them. Leaving the list or cancelling clears
the preview.

### File transfer conflicts

The file browser uses the shared confirmation dialog for matching destination names
during upload, download, paste and drop in both the main and independent windows.
The dialog shows the destination, names and counts. Cancel receives initial focus.
Skip existing and continue is the primary action, and Replace is marked as destructive.
Long names and footer actions wrap at narrow widths. An informational toast shows
the skipped and remaining counts, including zero when every item conflicts.
Transfer and move progress count only the items selected to run.

### File history commands

- Location: file browser list context menu and toolbar history.
- Actions: undo/redo via context menu or Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z; permanent delete
  via context menu or Shift added to the platform delete chord, with explicit confirmation.
- Layout/states: menu actions use the shared overlay; history retains responsive dialog
  wrapping, loading/error/empty states and disabled operations for uncertain work. Existing
  retained data can be explicitly cleared to release space. No extra list toolbar row.

### Forwarding host management

The main document shares the host column, tree, table and search controls.
Forwarding groups, subgroups and favorites belong to the forwarding host list.
Drag and drop is available in the unsorted tree with search cleared. Each list
owns its search and collapse state. Searching reveals the ancestors of matching
hosts and preserves the normal collapse state.

Batch controls target host scopes. The sidebar toolbar acts on all hosts or
the current search results. Row actions cover one host, and tree controls cover
a group, Favorites or Ungrouped. Group actions collect matching descendants,
including collapsed subgroups. Favorite hosts listed in Favorites belong to
that section for batch actions. Rule-name and port filters determine the host
scope. Starting covers every eligible saved port forward on those hosts and
skips running, starting and retrying rules. Host rows show running counts and
startup or retry status. When a host row or group has mixed states, its menu
offers Stop. After confirmation, stop submits running rules tied to their rule
revision and listener runtime ID. The list shows batch failures. Connection
and host key prompts use the existing SSH dialog.

The sidebar separates actions for proxy groups and port
forwarding. When a host has both configured, the row shortcut targets port
forwarding and the More menu exposes independent proxy start and stop actions.
Proxy-only rows show the proxy start or stop shortcut directly. Starting or
stopping either type leaves the other type's runtime alone. The host search
also indexes proxy group names for `@rule:` and enabled proxy listener ports
for `@port:`. Matching a proxy group or its listener adds the host to the search
results. The chosen action still determines which forwarding type is affected.

Forwarding host rows expose Edit and Delete in the overflow and context menus.
The Port forwarding toolbar in the main detail tab also offers these actions.
Users switch hosts from the sidebar list. Editing opens the forwarding-scoped
host editor. Confirmed deletion removes the copy, closes its detail tab and
clears the source mapping so the host can be imported again. Menus remain
available in narrow panels. Both row menus use short action labels that wrap
at narrow widths. Port forwarding and proxy actions include the host name in
their accessible names. Failed deletion preserves the host and its mapping.

The native window keeps list switching, search and import available. The host
list sits beside a selected detail in wide windows and above it in narrow
windows. Details continue to use window-scoped services. The list uses the
coordinator projection. Column configuration, group management and batch
start/stop are supplied by the main document only.

### Getting started tour

Welcome, the activity bar gear menu and the `tour.open` workbench command open one
on-demand guide. The dialog uses a chapter list, a compact picker at narrow widths
and a searchable list of steps. Arrow keys and Enter navigate results. A step shows
the feature path, instructions and chapter progress. The overlay follows visible
controls as content loads and resizes. Missing targets show a prerequisite or an entry point.

The guide can reveal a mounted view, open a blank host form or show a settings category.
It leaves existing drafts and independent windows alone. A section scrolls into view with
its controls. Expanding a disclosure updates the highlighted area. Pointer input reaches
the highlighted controls directly. Tab cycles between them and the guide. The dimmed area
blocks clicks without dismissing the guide. The guide never dispatches actions on its own.
Closing with ×, Esc or Finish keeps the current view. **Exit and go back**
restores the starting tab if it is still available and preserves edits. Only the last step
ID survives closing the guide within the same window. Locking the application closes the guide.
