# User habit persistence and management

Habits are user data. Restarts, upgrades and replacing application bundles must preserve them; never clear them based on package versions.
Settings → Usage habits is a separate searchable section. Each category explains its scope, reset effects and timing.
Important consequences use visible text and warning surfaces. Review selected categories before explicitly confirming a reset; preserve selection and errors on failure.

| Category              | Storage and restoration                                                                                              | Reset scope                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Native windows        | window-state in the app configuration directory; size, position, maximization, fullscreen; native display correction | Default size and centered position for main and current independent windows, then persist                                       |
| Panels                | Private `user-habits-v1` settings-table record with a synchronous browser cache                                      | Presentation, floating geometry, open/pinned state, sidebar selection, hidden activity icons and private workspace floating geometry |
| Typography            | Existing app Settings; imported fonts stored separately                                                              | Font selections and UI/monospace sizes; retain imported files                                                                   |
| Appearance and layout | Existing app Settings                                                                                                | Theme, colors, custom CSS, density, motion, sidebar/right-panel widths and host list style                                      |
| File views            | Private habits for per-location layout and favorites for saved SSH hosts                                              | Clear favorites immediately. Reopen views to apply the layout reset                                                             |
| Open paths and panels | Existing tabs and frozen workspace v1 layout; remote paths restore offline without connecting SSH                    | Clear the next-start snapshot, preserve current editors, pause snapshot saving for this session to prevent immediate recreation |

Each task status entry opening restores the bottom-right anchor above the status bar; the popover can be moved and resized during that opening. The activity entry always opens the sidebar panel. Other presentations keep saved geometry clamped to the available area, and hidden-window measurements must not overwrite it.
Workspace floating geometry is a private extension and does not change the frozen public workspace v1 contract.

Startup reads the native durable record before rehydrating already-created panel stores and restoring the workspace. Migrate legacy localStorage only when the native record is absent; an empty record is an intentional valid reset.
A failed native read must never overwrite existing data with defaults. Show the error in the management page.
The main document serializes writes of the latest snapshot. Independent documents notify it through same-origin storage events and do not receive generic settings/database authority.
Native validation bounds key namespaces, entry count, individual values and total size. Never log habit bodies, directory paths, document contents or credentials.
Forwarding imports store source host IDs in `tunnelde.forwarding.sources` and their
forwarding copy IDs in `tunnelde.forwarding.sourceMap`. These two private keys persist
alongside panel preferences. Deleting a copy removes its mapping so the source can be imported again.

The main forwarding sidebar stores its tree or table view, column order,
visibility, widths and sort in the private panel habit
`tunnelde.panels.forwarding.columns`. Before the first customization, it uses the
built-in columns from the main host list preferences. Changes in the forwarding
sidebar save independently. Resetting panel habits clears the forwarding
override and restores the fallback to the current host list preferences.
Forwarding groups, membership, host order and favorites are saved host data and
survive the habit reset. Search and collapse belong to the ephemeral panel view
state, with a separate collapse state for the active search.

Remote directory favorites use a separate record in the private file-view namespace.
The main document validates the live session against the saved host ID and SSH
address before storing absolute directory paths. Independent file windows receive
only the favorites for their selected, registered sessions and submit changes
through the leased file preference action. Settings details show the total count.
Detached Settings uses the closed `habitsReset` / `habitsDetails` owner effect and the same main service. Its private projection contains status and counts only.

Acceptance covers legacy migration, native restoration after an update, rehydrating initialized panel stores, ordered slow writes, retaining unreadable durable data, category resets preserving hosts/credentials/drafts, and matching behavior in main/detached Settings.
See the [UI surface catalog](ui-surface-catalog.md) for visual conventions.

Each category has an independent disclosure that loads concrete records on demand, labels saved/current/default values, and allows selecting long paths. Expanding never selects a reset. Failed reads show an error and refresh action. Reset invalidates old details. Current/saved window geometry uses physical pixels; default sizes use logical pixels, as explained in the details. Workspace details expose only known layout/path fields, never editor content.

Monitoring card order, column spans and heights are panel habits stored per host and retained across upgrades. Resetting panel habits clears all monitor layouts. Narrow panels temporarily use one column without replacing saved wide-panel dimensions.

<a id="rule-user-habits"></a>

> !rule-id `user-habits`
>
> Only visible floats persist geometry; keep habits private and writes ordered without clearing live editors.
>
> - !check [web-tests](../../../../tests/components/layout/panels/useFloatingPanel.test.tsx)
>   - !case `never persists hidden/docked geometry during resize and clears inline geometry on docking`
>
> - !check [web-tests](../../../../tests/store/habits/habits.test.ts)
>   - !case `serializes changes so a slow write cannot replace a newer position`
>   - !case `clears only the next-start workspace snapshot and preserves current editors`
>   - !case `restores private floating geometry without changing public workspace records`
>
> - !check [web-tests](../../../../tests/store/habits/habitDetails.test.ts)
>   - !case `projects only the requested settings fields, without network credentials`
>   - !case `projects known workspace fields and excludes arbitrary tab state`
