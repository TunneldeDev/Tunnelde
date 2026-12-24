# Shared UI controls

Use `src/components/ui/` for interactive controls rather than duplicating controls
or their geometry in feature styles. Existing wrappers include `Button`,
`IconButton`, `Input`, `Textarea`, `Select`, `SearchField`, `Switch`, `Field`, menus
and dialogs. Compose these primitives; do not wrap every semantic HTML element.

`Select` measures the open list and its footer before painting. The popup fits
inside the viewport, uses the roomier side when it cannot fit below the trigger,
and scrolls the highlighted option into view. Long labels truncate visually and
retain their full accessible text.

`Segmented` uses one Tab stop at the selected radio. Tab and Shift+Tab enter that
selection and leave for the adjacent control. Right/Down and Left/Up select and
focus the next or previous option in display order, wrapping at either end.
Focus scrolls an offscreen option into view in wrapped or scrolled forms without
changing control geometry. Already handled keys, modifier chords and active IME
composition leave selection unchanged. Space and click use the existing button
activation, preserving disabled fieldsets and form submission behavior. Host
protocol, SSH key source and RDP resolution mode share this control.

`layout/Disclosure` provides a native, keyboard-operable expandable section with
a consistent heading and status summary. Interface-provider settings use it to
stay compact by default and expand automatically when filtering settings. The
collapsed summary includes customized and unavailable selection counts; opening
the section never starts a plugin or saves a selection.

`Switch` lives in `form/Switch.tsx` (`form/Field.tsx` keeps a compatibility export).
It supports native button attributes, `ref`, `className` and `style`; its controlled
state, role and button type remain owned by the component. `SwitchRow` adds an
associated label, an optional accessible hint and a shrink-safe text/control row.
Use it for a setting with an explanatory paragraph. Long text wraps instead of
compressing the switch. Standalone switches retain the same non-shrinking track.

Customize switches through scoped CSS properties:

- `--td-switch-width`, `--td-switch-height` (defaults: 32px and 18px; width must be
  at least the height, height greater than 6px). Thumb size and travel follow them.
- `--td-switch-track`, `--td-switch-border`, `--td-switch-active`.
- `--td-switch-thumb`, `--td-switch-thumb-active`.
- `--td-control-row-gap` (default: 16px).

Colors fall back to the existing theme tokens. Keep layout constraints in the
shared component, feature-specific arrangement in feature CSS, and preserve
native keyboard, focus, disabled and label behavior. Host file import/export use
`FileInput`/`FileOutput`; download arrows are reserved for download actions.

<a id="rule-responsive-toolbar"></a>

> !rule-id `responsive-toolbar`
>
> Apply overflow at resize time without layout animation; retain original controls and invocable overflow actions.
>
> - !check [web-tests](../../../../tests/components/layout/panes/TabBarToolbar.test.tsx)
>   - !case `commits responsive overflow before the resize callback returns and retains controls`
>   - !case `does not animate responsive toolbar geometry but keeps decorative transitions`

## Settings navigation

Settings owns one document-local scroll routine for sidebar destinations. Plugin
security approvals, sources, runtime controls, provider targets, plugins and groups
expand their native or controlled disclosure ancestors before scrolling. Compute
positions relative to the Settings body in local scroll units, including borders
and transformed containers. Each click issues a new request, including repeated
clicks on the current destination. Wait for asynchronous configuration content and
cancel superseded requests. Navigation preserves dirty drafts and scrolls the
Settings body within its owning document.

<a id="rule-settings-plugin-navigation"></a>

> !rule-id `settings-plugin-navigation`
>
> Reveal sidebar destinations after disclosure expansion and deferred mounting, repeat same-target requests, and keep scrolling local to the owning Settings body.
>
> - !check [web-tests](../../../../tests/features/settings/runtime/SettingsPluginNavigation.test.tsx)
>   - !case `expands approved security and provider ancestors and scrolls each sidebar destination locally`
>   - !case `waits for deferred plugin and group mounts, repeats navigation and retains dirty drafts`
>   - !case `uses the owning document and transformed local scroll units inside an iframe`
>   - !case `cancels a deferred destination when another request or category supersedes it`
>   - !case `opens nested controlled and native details before measuring their destination`

## Form width and responsive constraints

A form or business grid owns its width; fields fill the grid column they occupy by
default. Do not stack fixed limits such as `max-width: 300px/320px/480px/640px`
on sibling fields to tune their visual alignment. Those limits create several
different field widths as a window or panel grows and hide real shrinking problems
in narrow layouts.

- Prefer `width: 100%`, `min-width: 0`, `min-inline-size: 0` and
  `grid-template-columns: repeat(2, minmax(0, 1fr))` so content follows its container.
- If reading width needs a limit, constrain the whole form or content block rather
  than individual fields in the same group. State the concrete readability or content
  reason beside the business style; do not use an unexplained fixed-pixel constant.
- Inputs, selects, switch descriptions and two-column endpoint cards must share the
  same parent width and spacing. Do not compensate for intrinsic control size with
  different `max-width` values.
- Check sibling field edges, wrapping and action placement in wide windows, narrow
  panels and container-query breakpoints. Prefer a single column in narrow spaces
  instead of shrinking another fixed cap.
- When historical styles introduced groups of field-level `max-width` values, fix
  the container and grid constraints rather than adding more width exceptions.

Allowed width limits must fall into one of these categories and carry a nearby
reason in the style:

- Dialogs, menus, tooltips and command palettes may cap against the viewport so they
  never exceed the available screen.
- Icons, switch tracks, tags, status entries, table columns, path crumbs and
  intentionally truncated text use control-level fixed dimensions.
- Long-form content, Markdown and chat messages may use a reading measure. It limits
  line length only; it must not cap the page, list, form or tool container.
- Data tables may keep a readable `min-width` and scroll horizontally inside their
  own container instead of expanding the page beyond the window.
- Deliberately centered brand layouts such as Welcome may keep a narrow content
  column, but must be distinct from ordinary page bodies and documented in CSS.

When adding or refactoring a page, inspect `max-width`, fixed `width`, `flex-basis`
and `min-width`. If sibling fields or the page body are fragmented by several pixel
constants, remove the limits and return to container, grid and breakpoint rules.

<a id="rule-design-review"></a>

> !rule-id `design-review`
>
> Prefer incremental refinement and validate visual hierarchy, typographic quality, themes and realistic widths.
>
> !manual-reason Perceived hierarchy, intentional visual tradeoffs and OS-rendered typography cannot be determined from a JSX or snapshot test.
>
> !manual-acceptance Inspect wide and narrow layouts in both themes; show that controls do not collide and that the smallest sufficient change preserves the intended hierarchy.

## Command palette input layout

The palette search row keeps its 40px control height as typing changes the number
of results. Its margins and controls fit inside the dialog at wide, narrow and
short viewport sizes. The palette constrains the shared `SearchField` flex and
width behavior for its column layout.

<a id="rule-command-palette-input-layout"></a>

> !rule-id `command-palette-input-layout`
>
> Keep the command palette search row and its input/actions bounded while typing short, empty-result and maximum-length queries across search modes, themes and viewport sizes. Preserve keyboard selection, execution, dismissal and focus restoration.
>
> - !check [ci-tests](../../../../scripts/qa/command-palette/layout.test.mjs)
>   - !case `command palette keeps typed input bounded with production styles and keyboard behavior`
>
> !manual-reason Browser engines with production components and styles cannot establish the final OS WebView font rendering and native input-method behavior.
>
> !manual-acceptance In native windows, type `h`, other characters and long queries in the palette at wide and narrow sizes in both themes. Confirm stable row height, visible controls and caret, usable IME composition, result selection, Enter execution and Escape dismissal.

## Help and passwords in compact surfaces

`overlay/Tooltip` provides delayed hover, focus and touch/click help, Escape-first
dismissal, hoverable content, viewport clamping and unmount cleanup. Its portal
avoids scroll-container clipping. Associate the trigger with the description ID
passed to its render callback. `form/HelpHint` supplies the circled question mark
beside a label; keep it outside `<label>` so help never toggles the control.
Native `title` alone is not adequate for keyboard or touch users.

`Field` and `SwitchRow` inherit `HelpPresentationProvider`: full pages default to
`inline`, `Dialog` defaults to `tooltip`, and compact panels should provide the
same context. Override with `hintPresentation` where needed. Dialog's `help`
appears beside its title, not in a separate body row. Only static explanations
belong in help: errors, results, security warnings, consent and generated-password
acknowledgments remain visible (`inline` when necessary). Never infer which text
to hide from its wording or CSS class.

`PasswordInput` embeds reveal/hide and optional explicit copy actions on the
right. It supports controlled visibility; revealing never changes the password or
submits its form. Copy requires an explicit callback and never reads the clipboard.
Host export selection actions sit before Cancel in the footer and affect only
shown hosts when filtering.

<a id="rule-dialog-focus"></a>

> !rule-id `dialog-focus`
>
> Keep focus in the active dialog, restore the opener, and let a child Select consume Escape before its parent.
>
> - !check [web-tests](../../../../tests/components/ui/overlay/Dialog.test.tsx)
>   - !case `focuses a usable input and traps Tab while ignoring hidden and excluded controls`
>   - !case `recovers focus from outside and restores the opener on close`
>   - !case `uses Escape to dismiss a child Select before closing the dialog`

## VS Code workbench reference

Use VS Code's workbench interaction model as the reference, not a wholesale
visual reskin. Keep Tunnelde's branding, existing theme tokens and continuous
corners. Prefer small, shared-component corrections over feature-local styling.

- Separate the workbench area, view container, section/group and content row.
  Do not style a forwarding rule like its group heading. Merge redundant title
  levels when a container holds only one view; keep its actions discoverable.
- A view has one identity and one business-resource owner across sidebar, dock,
  floating and independent-window presentations. Moving or hiding is not stopping
  work. Restore drafts, selection, scroll and focus; failed moves keep the source.
- Put related creation actions together in the title toolbar. Less frequent,
  context-specific actions belong in the shared overflow/context menu. Toolbar,
  menu and keyboard entry points must invoke the same command and enabled state.
- Offer keyboard alternatives to drag-only operations, visible focus and
  accessible labels. Empty, loading, error and disconnected states are distinct;
  do not turn a loading or error placeholder into a ready destination.
- Match extension concepts (commands, context, contribution points, scoped
  events/disposables) where useful, but advertise only implemented capabilities.
  VS Code is a design reference, not a claim of API/binary compatibility or a
  reason to weaken permissions, lifecycle fences or native ownership checks.

Reference implementations: VS Code
[`PanelPart`](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/browser/parts/panel/panelPart.ts)
and
[`ViewPaneContainer`](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/browser/parts/views/viewPaneContainer.ts).

[UI/UX surface catalog](ui-surface-catalog.md)

Keep important information prominent: errors/conflicts use error color, tint or border, an icon and
a reason. Color alone, tooltips and silently added controls are insufficient. Generated export
passwords require a separate save confirmation with selectable password, explicit copy, continue
and cancel; confirmation precedes file export. Import previews identify direct/dependent conflicts
and explain both blocking reasons and their resolution.

## Layout and interaction conventions after acceptance fixes

Retain the existing light/dark themes, brand colors and continuous corners. Use theme tokens, shared
controls and the workbench hierarchy. Settings groups, the host tree, port forwarding and domain
forwarding share a heading → indented body structure. Expanded content uses `--td-border` hierarchy
lines to show ownership, while retaining headings and keyboard disclosure state. Plugin descriptions
and tags share a content start. Keep the plugin security heading separate from its switch row; long
explanations must not compress switches.

- `NumericChoice` composes `Select` and `NumberPreference`. Preserve quick presets and show an input
  alongside the custom choice. Durations, sizes and rates retain real unit selectors. Unitless counts,
  including concurrent segments and SFTP requests per segment, omit `numericUnits` and the unit selector.
  A single real unit retains its existing display. Changing display units preserves the API base value.
  Keep ranges, rounding and frontend/backend validation consistent. Enter or blur applies values; invalid
  drafts retain visible errors. Unit/custom choices are capturable view state.
- Segment counts allow 1–8, chunk sizes 256–16384 KiB, and requests 1–64; zero means automatic.
  Rate limits display KiB/s, MiB/s or GiB/s. Tab width allows 1–16. Monitor intervals allow
  1000–30000ms, entered in seconds or milliseconds. Preference definitions and Rust sanitization
  remain the source of truth for limits.
- Respond to the panel's own narrow width: truncate headings/paths, wrap action groups, and keep
  icons/switches sized. Do not clip required actions. Prevent vertical card shrink and scroll the
  body; About cards keep a 16px gap. A `Field` followed by `SwitchRow` uses shared row spacing. Font
  previews retain adequate height and separate Latin grids, CJK grids and symbols into lines for
  alignment comparison.
- Host duplication lives on the detail heading right and requires confirmation before creation.
  Read the host again at confirmation to avoid stale snapshots. Clicking command history replaces
  current input; double clicking replaces and executes. Retain explicit execution and keyboard access.
- Installed plugin details list permissions and contributions when their manifest is available;
  view launchers sit beside top actions. If an uninstalled catalogue entry lacks a complete manifest,
  explicitly state that the information is unavailable instead of inferring permissions.
- Update settings provide a separate Release history panel with loading, empty, partial-result,
  error and retry states. Ignore old responses after channel changes and render notes on expansion.
  This entry only browses official notes; installation uses the existing checked-update flow.
  Arbitrary historical-version installation is not provided.

<a id="rule-numeric-choice-units"></a>

> !rule-id `numeric-choice-units`
>
> Omit unit selectors for unitless preference counts. Retain real units, base-value conversion, presets, automatic choices and custom integer validation.
>
> - !check [web-tests](../../../../tests/features/settings/components/NumericChoice.test.tsx)
>   - !case `omits unit selectors for unitless counts while preserving choices and validation`
>   - !case `opens existing non-preset counts without a unit selector and commits on blur`
>   - !case `retains real units and base-value conversion`
>   - !case `retains a single real unit and its base-value conversion`
