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

## Surface registry

| Feature and source location                                                                                                                         | Hierarchy and presentation                                                                                                                                 | Actions, narrow layout and states                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workbench, docked/floating panels: `components/layout/WorkbenchPanel.tsx`, `PanelWorkspace.tsx`, `panelWorkspace.css`                               | One panel heading; shared content across tabs, splits and floating containers                                                                              | Actions on heading right; menu alternative to drag; preserve drafts, selection and focus; distinguish staging, loading and failure                                                                                                                                                                                         |
| Host tree: `components/layout/HostTree.tsx`, `HostRowFields.tsx`                                                                                    | Search/filter above groups, hosts and secondary fields                                                                                                     | Create/import/group/view/overflow in panel heading; distinct selection and keyboard focus; fields wrap; only consecutive clicks on the same tree/table row count as a double click to connect; double clicks on rows do not select text; details remain selectable                                                         |
| Host table: `components/layout/HostTable.tsx`, `hostTable.css`, `lib/hosts/columns.ts`                                                              | Shared column tracks for heading and rows; default name/address/user distribute available width, with readable minima 120/140/96px                         | Persist explicit widths; scroll the whole table below its minimum width; no pinned name covering other cells; vertically sticky heading; full-row hover, selection and focus; sort, resize and reorder                                                                                                                     |
| Host export/import: `features/hosts/HostTransferDialogs.tsx`, `hostTransfer.css`                                                                    | Export options → separate password confirmation → file save; import preview → conflict handling → apply; explanations and warnings have distinct hierarchy | Explicit generated-password confirmation; cancel preserves the same password/settings; direct and dependent conflicts use error border/tint, icon and reason; copies mode explains resolution; blocked import remains disabled with a visible reason                                                                       |
| Host details: `features/hosts/HostPage.tsx`, `styles/app.css`                                                                                       | Host heading → details card → forwarding → proxy forwarding → contributions → footer                                                                       | 14px card gaps, no vertical card shrink; connect/files/monitor/processes and confirmed duplication at top; complete card borders                                                                                                                                                                                           |
| Port forwarding: `features/forwarding/ForwardingSection.tsx`, `forwarding.css`                                                                      | Heading and host summary left; groups and rows have separate hierarchy; card on page, compact section when embedded                                        | Add forwarding/add group → help → refresh on heading right; bulk actions near rows; local forms/errors; editor fields fill the container grid without field-level fixed widths; toolbars wrap and switch to one column when narrow                                                                                         |
| Proxy forwarding: `features/forwarding/components/ProxySection.tsx`, `forwarding.css`                                                               | Same card level as port forwarding; group rows show enabled endpoints, state and routes                                                                    | Add proxy group → help → refresh; start/stop and overflow on group rows. The editor lists Mixed, SOCKS5 and HTTP with a port field and switch per row. Disabled fields retain their port number. Narrow layouts stack editor fields while preserving each port row. Route editor headings distinguish adding from editing. |
| Connections/quality: `components/layout/ConnectionStatus.tsx`, `connectionStatus.css`, `features/connect/connectionQuality.css`                     | Summary/status indicator then expanded details                                                                                                             | Disconnect follows connection; text accompanies state colors; distinguish connecting, disconnected and failed                                                                                                                                                                                                              |
| Terminal: `features/terminal/TerminalPage.tsx`, `NativeTerminalPage.tsx`                                                                            | Full available content area, monospace character grid and separate tools                                                                                   | Shared commands/shortcuts; resize without reconnect; loading/disconnect/retry distinct; same content and theme in satellite; after background WebView release, restore tools, screen and parser state using the existing session                                                                                           |
| File browser: `features/sftp/SftpPage.tsx`, `NativeFilePage.tsx`                                                                                    | Path/tools above aligned file list; name primary, size/time secondary                                                                                      | Navigation/refresh/transfers near path; distinguish selection, loading, empty, failed and disconnected; allow scrolling                                                                                                                                                                                                    |
| File editor: `features/editor/EditorPage.tsx`, `CodeEditorSurface.tsx`, `CodeEditorSurface.css`, `NativeEditorPage.tsx`                             | Document toolbar, editing surface and status; native caret/selection/line numbers/monospace metrics; wrapping find panel below toolbar popovers            | Save/encoding/format in toolbar; find/replace controls stay legible and checkbox labels non-selectable; encoding popup stays above the find panel; staging inert, committed view restores draft/location; retired reads cause no false failure, real failures keep diagnostics                                             |
| Preview: `features/sftp/preview/previewPanel.css`, `NativePreviewContent.tsx`                                                                       | Content first, type-specific local tools                                                                                                                   | Loading/unsupported/failed states; no duplicate resource owner on move; staging read-only                                                                                                                                                                                                                                  |
| Tasks/transfers: `features/tasks/backgroundTasks.css`, `features/sftp/transferTasks.css`                                                            | Status summary → tasks → item progress/results                                                                                                             | Pause/resume/cancel follow item; textual running/attention state; hiding is separate from cancellation                                                                                                                                                                                                                     |
| Output/diagnostics: `features/output/OutputPanel.tsx`, `output.css`, `components/ui/overlay/DiagnosticNotice.tsx`                                   | Fixed tools/filters, scrolling records; summary → expandable details → copy                                                                                | Event ID, specific operation, safe reason, IPC action/panel kind/generation/duration; exclude request bodies, file content and credentials                                                                                                                                                                                 |
| History: `features/history/HistoryPage.tsx`                                                                                                         | Search, entries and secondary metadata                                                                                                                     | Local entry actions; distinct empty/loading/failed; shared filters/menus                                                                                                                                                                                                                                                   |
| Monitor/processes: `features/monitor/MonitorPage.tsx`, `ProcessesPage.tsx`, `processes.css`                                                         | Peer session panels for monitoring/processes, each reusing its existing content and aligned values                                                         | Refresh in heading; explicit confirmation for destructive process actions; disconnected is not zero data                                                                                                                                                                                                                   |
| Settings: `features/settings/SettingsPage.tsx`, `fontSettings.css`, `settingsProfiles.css`, `storageSettings.css`                                   | Section → field → explanation; inline help on roomy pages, tooltips in narrow dialogs                                                                      | Shared Field/SwitchRow/Select, associated validation; sections, search and forms fill the available body width without page-level fixed caps; consistent action hierarchy for fonts/profiles/storage                                                                                                                       |
| Known hosts: `features/settings/KnownHostsPage.tsx`, `KnownHostsList.tsx`                                                                           | Readable host identity/fingerprint grouping, selectable text                                                                                               | Refresh near heading; search and list fill the body width; forget/delete clearly destructive; loading differs from empty                                                                                                                                                                                                   |
| Plugins/list/detail/config/tools/views: `features/plugins/PluginsSection.tsx`, `PluginDetailPage.tsx`, `configuration/components/configuration.css` | List → detail → configuration groups; explicit runtime/permission/enablement state                                                                         | Install/enable/start-stop/grants separate from config save; installed list filters by enabled state; disabled plugins expose enable and uninstall but no runtime or contribution actions; shared controls; lists, details, tools and configuration fill the body without page-level fixed widths; long-form/chat reading measures may remain; diagnostics on failure; visible consent risks |
| Plugin views/recovery: `features/plugins/PluginViewPage.tsx`, `recovery/components/recovery.css`, `components/layout/ProviderSurface.tsx`           | Host panel hierarchy; recovery summary and details                                                                                                         | Distinct loading/unavailable/retired/recovery failure; moving does not restart plugin or discard draft                                                                                                                                                                                                                     |
| Welcome/about: `features/welcome/WelcomePage.tsx`, `features/about/AboutPageView.tsx`                                                               | Brand and main entry first, muted secondary information                                                                                                    | Discoverable connect/import; About entries route to Settings → About; nonshrinking cards with 16px gaps                                                                                                                                                                                                                    |
| Search/menus/dialogs/notices: `components/ui/`, `components/layout/HostSearch.tsx`                                                                  | Shared controls, focus, disabled state, continuous corners and portal overlays                                                                             | Keyboard/touch/Escape ordering; help avoids scroll clipping; notifications expand/copy the same diagnostic                                                                                                                                                                                                                 |

## Change and acceptance record

2026-12-05: added persisted plugin enablement, installed-list status filtering and row/detail controls; disabling removes runtime and contribution actions until re-enabled. Synthetic component tests cover filtering and action relay; native runtime acceptance remains required.
2026-12-04: audited fixed widths page by page and removed page-level caps from port forwarding, SOCKS5, plugin configuration, Settings, plugin lists/tools/views, known hosts and usage habits, leaving width to container grids and the page body; documented the limited cases where width caps remain valid.
2026-11-25: aligned forwarding and SOCKS5 heading tools/borders, prevented host detail card shrink,
introduced default fluid host columns while preserving explicit widths, removed pinned-name occlusion,
and checked native ownership for editor reads racing a transfer commit. Generated export passwords
now use a separate save confirmation; direct and dependent import conflicts are highlighted. Future changes must consider
main/satellite, wide/narrow, light/dark and empty/populated/failed states. Record checks actually
performed; do not imply unperformed cross-platform acceptance.

## Usage habit management

Settings → Usage habits: `features/settings/components/HabitsSettingsView.tsx`. Content fills the Settings body; use the section heading, save status, descriptive category checkbox cards and a footer action toolbar. Wrap actions at narrow widths and scroll tall content. Keep errors and reset consequences visible; explicitly review selected categories before resetting. Background tasks default to the bottom right; status entry opens reset this anchor, while other presentations retain user geometry. See [User habits](user-habits.md) for category, upgrade retention and reset rules.

## 2026-11-27 acceptance fix conventions

Expanded host trees show hierarchy lines; floating tab-strip blank space supports dragging. Forwarding
and SOCKS5 groups use headings and indented bodies with hierarchy lines; narrow toolbars wrap. Host
duplication sits at the top right with confirmation; monitor/process entries sit beside files. Hidden
process pages suspend sampling, and session closure uses ordinary-consumer cleanup rules.

Settings support custom values and semantic units with matching frontend/backend ranges. Font previews
compare Latin/CJK grids on separate lines. Field/SwitchRow, plugin security switches, approved grants
and recovery disclosures use shared spacing and hierarchy lines. Conflict dialogs omit repeated prose
while retaining the actual conflict/actions. Plugin tags align with descriptions; details show known
permissions/contributions and view launchers sit beside top actions. History clicks insert commands;
double clicks execute them.

Transfers show rolling speed, average speed since the observation baseline and separate ETAs. Resume
retains the average baseline; a restart starts a new observation. Update settings offer independent
official history by channel with retry, even without an available update. Arbitrary historical-version
installation is not offered.

This round uses synthetic browser scenes with production components and automated tests. Physical
native-window dragging, real remote sampling, Windows/Linux and final installers require separate
acceptance. See [UI controls](ui-controls.md) for the shared conventions.

### Process pagination and height

The process page passes bounded flex height to the table viewport. Its footer provides first/previous/next/last navigation, direct page entry and 25/50/100/200 rows per page. Search and sorting reset to page one; size changes retain the page containing the current first row, and shrinking samples clamp the page. Controls wrap at narrow widths; very short windows allow container scrolling. Selection details and expanded metric help have bounded heights. Providers share the same native entries surface.

### Process actions and performance details

Process rows share the application context menu and Shift+F10: details, remote file location, stop and stop tree. Destructive actions require confirmation and identity revalidation. Run new task sits next to stop; its form retains command/directory input and displays errors or launch PID. Monitor page and panel share token-based detail cards, muted labels, monospace readings, wrapping device information and adaptive columns. Logical CPUs use a bounded scrolling grid, collapsed by default above 32 processors. Narrow/short panels scroll vertically. Missing values use em dashes with source limitations explained. Presentation changes reuse existing history and sampling.

Background tasks and Output share status button dimensions, typography, spacing, radii, hover, expanded and keyboard focus states. Running, paused, attention and aggregate progress enhance the same button without introducing a separate button style.

The retired monitoring inspector is no longer mounted, sampled or allocated width. Its status, settings and command entries are removed; performance and processes use their dedicated session pages/panels. Legacy preference fields and the Inspector extension slot remain compatible without restoring the old inspector. Compact Windows chrome reserves window controls in the rightmost workspace pane.

Task entry points determine presentation: the activity bar toggles the sidebar panel, while the status entry (including its standalone button when the status bar is hidden) toggles a bottom-right popover. Neither inherits the other entry’s presentation preference. Each status open resets the bottom-right anchor, recovering old invalid coordinates; dragging and resizing remain available during that opening, with content and task ownership retained. A panel transferred to another native window still focuses its sole owner. Only visible floating frames may commit geometry; docked, hidden, background or zero-size measurements must never overwrite it.

Monitoring dashboard: keep each resource’s chart, current reading and hardware details in one card. Columns follow the panel container, not the window: below 640px use one column, otherwise a 12-column grid. Card bodies scroll independently; long device names, addresses and unavailable readings must not cause overflow. Normal mode shows business data; Edit layout reveals ordering, full/half width, reset and corner resize controls. Earlier/later buttons and arrow keys supplement drag ordering. Resize previews once per frame, saves on release and rolls back on Escape or interruption. Store a versioned layout per host and clear it with panel habits. Layout changes retain sampling, chart DOM and history.

## Network connection test timings

Settings → Network & proxies → Test connection: `features/settings/components/NetworkConnectionTestView.tsx`.
Reuse themed cards, a responsive metric grid and monospace numbers. On port 443, primary timings, success
counts and quality colors all use three independent HTTPS requests; other ports explicitly show TCP/tunnel
setup. Failures never count as zero, zero spread shows 0 ms, and aggregate partial-success classification
takes precedence over the final sample. Keep the explanation visible and collapse to one column in narrow
panels. Invalidate old results when routes or measurement semantics change; never mix timing definitions.

Text selections invert the region foreground and background across ordinary text, syntax-highlighted editors and terminals. Inactive selections remain legible; do not use a low-contrast accent tint.

File-browser previews navigate the current pane’s visible sorted files, excluding folders. Arrow keys move between files; another Space closes the preview and held-key repeats do not close it. A docked preview follows single-file selection in its originating pane and reads only the current target. Target changes release old tickets and discard late results. Inputs, buttons and media controls retain their keys; Shift+arrows still select text. The host owns navigation without expanding plugin read authority.

File-browser details draw one focus/drop frame on the fixed viewport, never an outline or shadow on scrolling content. Horizontal and vertical scrolling leave the frame in place. Column view marks the current column heading; row selection keeps its accent fill. Buttons and inputs retain their keyboard focus indicators.

Copy path uses the same editable spelling as the path field: remote Windows OpenSSH `/C:/…` loses the slash before the drive letter, while POSIX absolute paths stay intact. File operations retain canonical SFTP paths; never strip slashes globally from read, delete or rename targets.

Floating windows and splitters share pointer ownership: preview at most once per frame, synchronously apply release coordinates, then commit once without depending on a prior move or animation frame. A final WebView move reporting the primary button released completes the gesture. Escape, blur, pointer cancellation, capture interruption, hiding and unmounting still cancel and roll back. Resizing preserves content and connections without remounting.

System monitoring selects native remote collectors for Linux, Windows and macOS. Unknown or first-interval CPU/network/disk values render as unavailable with chart gaps; a failed core collector preserves the last successful dashboard and shows an error. Windows load average remains unavailable.
