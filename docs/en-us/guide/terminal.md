# Terminal keyboard and clipboard

The terminal uses xterm for cursor modes, escape sequences, rendering, mouse reporting and bracketed
paste. SSH carries xterm's input stream; ordinary arrows and control keys are not reconstructed as
text or shell commands. Paste goes through xterm so applications receive their negotiated paste mode.

## Name a terminal tab

If you open two shells on the same host, give them short names such as **Logs** and **Build**.
Right-click a terminal tab or open **More** for the current tab and choose **Rename terminal tab**.
In a separate window, use **More** on the tab group or floating panel. Enter a name and press Enter.

Hover over the tab to see the host name. Quick access finds open tabs by alias or host name.
Choose **Reset** or save an empty alias to show the current host name again. The alias follows
the tab between windows and disappears when you close it. It leaves the saved host unchanged.

## Negotiated keyboard input

Applications can query and enable the Kitty keyboard protocol. The terminal engine then encodes
modified keys, including Shift+Enter, and the requested press, repeat and release events. SSH carries
these bytes unchanged. Restoring a protocol stack or leaving the alternate screen restores the
previous keyboard mode. Checkpoints preserve both screen stacks during frontend recreation.

Ordinary shells retain legacy input until they enable an enhanced protocol. Shift+Enter continues
to send carriage return to a legacy shell; it becomes a distinct key in a compatible application
that negotiates the protocol. An intermediate terminal multiplexer must support and forward the
negotiation. Tunnelde does not force application-specific key sequences globally.

The engine and its addons are pinned to matching xterm 6.1 prerelease packages for native Kitty
support. The version-specific checkpoint adapter is tested against the distributed parser.
Handled host shortcuts follow their configured propagation policy; unhandled input stays with
xterm. A consumed shortcut's release is also suppressed, avoiding unmatched remote key releases.

Implementation references: [xterm keyboard service](https://github.com/xtermjs/xterm.js/blob/master/src/browser/services/KeyboardService.ts),
[VS Code terminal integration](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/contrib/terminal/browser/terminalInstance.ts),
[Zed mappings](https://github.com/zed-industries/zed/blob/main/crates/terminal/src/mappings/keys.rs),
and [Kitty protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/).

## Desktop editing and clipboard

macOS editing defaults translate desktop gestures into terminal input:

| Gesture                | Terminal sequence   | Common shell behavior     |
| ---------------------- | ------------------- | ------------------------- |
| Command + Left / Right | Ctrl+A / Ctrl+E     | Line start / end          |
| Option + Left / Right  | Escape+b / Escape+f | Previous / next word      |
| Command + Backspace    | Ctrl+U              | Delete towards line start |
| Command + Delete       | Ctrl+K              | Delete towards line end   |

The remote shell or application ultimately interprets these sequences. In particular, the range
removed by Command+Backspace depends on what the application does with Ctrl+U. The Command
line-editing bindings send the same control bytes even in Kitty mode, so they also work in tools
such as Pi without remapping the Command modifier globally. The Option word-movement defaults
still defer to enhanced input; explicit user bindings or advanced rules can opt in to the editing
commands. Search for the Terminal category in keyboard settings to override or disable individual
bindings. Other platforms have no extra defaults for these commands. Input method composition,
AltGr, ordinary cursor keys and unhandled modifiers remain with xterm. Command+C/V remains
copy/paste, Command+A selects the terminal buffer, and Control+C can still interrupt a process.

Under **Settings → Terminal → Copy and paste**, these controls govern copying from a terminal.

- **Copy when selecting text** copies xterm-owned selections. Mouse-aware TUIs can own their own
  selection; use Shift while dragging to request a normal terminal selection.
- **Allow terminal applications to copy text** is enabled by default. It accepts bounded UTF-8 OSC 52
  writes after a recent mouse selection or copy gesture in the active terminal, including writes
  emitted before mouse release. This lets TUI copy operations work when ordinary copy-on-selection
  is disabled. Turn it off to reject application clipboard writes. Background/inactive terminals,
  unsolicited writes and clipboard queries are rejected; clipboard read access is never granted.

Only a terminal application that emits the clipboard protocol can copy its own selection through
OSC 52. A multiplexer or intermediate SSH layer may require its own clipboard configuration.
The application clipboard setting cannot enable an unsupported protocol in a remote program.

## Paste a screenshot or file into an SSH terminal

**Enhanced terminal clipboard** is on by default. To paste only text, turn it off in
**Settings → Terminal → Copy and paste**. Check the active host before pasting an attachment.
The SSH account needs SFTP access and permission to create a private directory on that host.

1. Copy a screenshot or select and copy regular files in your file manager.
2. Focus the remote shell or coding agent and press **Ctrl+V** (**Command+V** on macOS).
   You can also choose **Paste** from the terminal menu.
3. Tunnelde uploads the selection and inserts the remote paths into the current input.
   Review the paths before pressing Enter. Your agent must be able to read files at those
   paths. Ordinary text, including a path copied as text, stays text.

Wait for the agent to finish starting before pasting. In Codex CLI, a recognized image appears
as `[Image #1]`, with a separate number for each image. If only a path appears, check that
the agent supports image inputs and can access the same filesystem as the SSH account.
Shells and other programs can use the uploaded files by path.

**Remote upload directory** defaults to `/tmp/tunnelde-clipboard`. Choose a writable absolute
POSIX path and select **Apply** to change it. Each paste creates a separate private subdirectory.
The SFTP account needs access to the directory even if you switch users in the shell.
Choose a directory owned by that account if another account already owns the default.
Images become PNGs. File pastes accept up to 16 regular files totaling 100 MiB. Folders and
symbolic links are unsupported. Spaces and punctuation in filenames may be replaced with
underscores. Paths are quoted for POSIX shells when needed.

You can still paste text during an upload. Typing, pasting text or leaving the terminal prevents
a delayed path from appearing in your input. Use **Copy** in the notice to recover the paths.
An interrupted batch inserts no paths. The notice lets you copy paths for files that finished.
Cancel an upload in the transfer list. To retry, paste the original files again.
Uploaded files remain on the host until you or the host remove them. Avoid pasting sensitive
files into an untrusted session.

[Command history, privacy and shared service behavior](history.md).
