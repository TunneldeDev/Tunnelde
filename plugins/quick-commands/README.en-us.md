# Quick Commands

Quick Commands adds a Tunnelde sidebar for a small personal library of named shell commands.
Each command can be edited before it is sent to a deliberately selected SSH terminal.

## Install

In Tunnelde, open **Plugins → Install plugin** and choose this directory. The selected folder
must contain `tunnelde-plugin.json` at its root. You can also package this directory as a ZIP
with the manifest at the package root.

This is a trusted frontend plugin. It does not need Node or a separate service. Tunnelde asks
for approval because the frontend runs in the host JavaScript context and can write to an SSH
terminal through the declared API.

## Permissions

| Permission       | Use                                                                        |
| ---------------- | -------------------------------------------------------------------------- |
| `ui.trusted`     | Loads the trusted sidebar frontend and host UI components                  |
| `sessions.read`  | Lists currently authenticated SSH sessions                                 |
| `workspace.read` | Matches open terminal tabs to live SSH sessions and detects the active tab |
| `ssh.exec`       | Writes reviewed text to the selected SSH terminal                          |

The plugin does not read passwords, keys, terminal output, files or saved hosts.

## Use the command library

1. Open the **Quick Commands** sidebar.
2. Choose a target from **Target terminal**. The active SSH terminal is selected on the first
   refresh when one exists. A target is offered only when a live session has a matching open
   terminal tab.
3. Select **New command** or edit an existing entry. Names, command text and descriptions are
   stored in plugin-scoped persistent storage. They remain after the plugin restarts.
4. Use the search field to filter by name, command text or description.

The library accepts up to 128 entries within a 224 KiB encoded storage budget. Names are
limited to 120 characters. Command text is limited to 8,000 characters and descriptions to
1,000 characters. The lower storage budget leaves room inside Tunnelde's 256 KiB plugin
storage limit for serialized metadata.

## Insert and Run

Both actions open an in-panel review with the complete command and selected terminal. The
plugin then asks for a separate manual confirmation through Tunnelde.

**Insert** writes the command text without Enter. This leaves the terminal ready for you to
inspect or edit before running it.

**Run** writes the command text followed by carriage return. This submits the command to the
selected SSH terminal.

The plugin reads workspace and session state again before showing the confirmation and again
after confirmation. If the selected terminal tab closes or is replaced, the write is cancelled
and you must choose a target again. A missing or disconnected terminal leaves the action
disabled. Clicking a command never chooses a different target silently.

## Persistent data and recovery

Commands use the plugin-scoped storage key `commands.v1`. Storage is isolated from other
plugins and outside the installed package. If saved data fails validation, the plugin leaves it
untouched and disables editing so the data can be recovered through the host storage tools.

Trusted frontend code is executable code from the installed package. Install this plugin only
from a source you trust and review the approval prompt before enabling it.
