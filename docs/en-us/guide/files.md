# File browser

[简体中文](../../zh-cn/guide/files.md)

Open **Files** from the activity bar or a host's file action. Each file panel has its
own source selector, path, selection and view preferences. You can open multiple
panels for the same source and drag their tabs into separate workbench groups.

## Columns and view preferences

In **View options**, choose **Details view** or **Column view**. Details view supports:

- Showing or hiding Type, Size and Modified columns. Name remains visible.
- Dragging a column header to reorder columns.
- Dragging the separator at a header's edge to resize that column. A focused
  separator also accepts Left/Right in 10-pixel steps, or Shift+Left/Right in
  50-pixel steps. Double-click a separator to fit its column to the header and
  currently displayed contents, including text hidden by ellipsis.
- Clicking a header to sort, with another click reversing its direction.

Filtering, grouping, hidden files and folders-first ordering are independent for
each panel. Column order and widths are saved with its view preferences.
Resizing previews changes while dragging and saves them on release. Esc or switching
away from the window cancels an unfinished drag. The separator between two file
panels follows the same behavior; double-click it to restore equal widths.
**Reset panel view** restores the default columns, order and widths, clears the
filter and grouping, and restores sorting and hidden-file defaults from Settings.

Column view expands folders along their hierarchy. Click a folder to open its next
column. Right opens a selected folder; Left returns to the parent and selects the
folder you just left. Clicking or typing in an earlier column makes it the current
operation target.

## Paths and keyboard navigation

Click a breadcrumb to navigate, or its adjacent arrow to list child folders.
Click the empty area on the right of the path bar, or press Ctrl+L (Cmd+L on macOS),
to edit the path. Enter opens the path; Esc cancels editing. Both return keyboard
focus to that panel's file list.

When browsing a saved SSH host, open **Folder favorites** using the star in the
path bar. Choose **Favorite current folder** to save the displayed directory,
then select it from the menu to return. You can remove the current folder there
or choose **Remove saved folders…** to remove an entry even if its directory no
longer opens. Use the arrow keys and Enter in the menu, or Esc to close it.

Favorites are shared by file panels connected to the same saved host, including
in independent windows. They survive reconnects and application restarts. A
different host, SSH account or address has its own list. Local folders and
unsaved connections do not have this menu. Resetting **File view habits** in
Settings clears all remote folder favorites.

Type to select a name, including committed input from an input method. Consecutive
characters form a prefix; repeated characters can match names such as `yy.exe`.
Arrow keys, Home and End move the selection; Shift extends a range and Ctrl/Cmd
click toggles individual entries. Refresh preserves surviving selected entries
and their range anchor. Navigating to a different directory starts a new selection.
Changes in another panel or a plugin also refresh the list without discarding a
path draft.

New files, folders and renamed entries use inline fields. Enter commits; Esc
cancels and returns focus to the list. The newly created or renamed entry is
selected and scrolled into view. A failed operation keeps the draft and reports
the error. Find platform-specific and customizable bindings in
[Keyboard shortcuts](shortcuts.md).

Files open inside Tunnelde. Space and the preview action open Quick Look;
compatible plugins can add preview formats. Text previews and the built-in editor
detect UTF-8/UTF-16 BOMs and common legacy encodings (including GB18030, Big5,
Shift-JIS, EUC-JP, EUC-KR and Windows-1252). The header's save encoding can be
changed after editing without replacing the buffer; saving converts the draft to
that encoding and defaults UTF-16 to a BOM. To reinterpret the saved bytes instead,
choose **Reopen with encoding…** while the document has no unsaved changes. Local
entries offer explicit native application/file-manager actions in their context
menu. Transfer behavior, recovery limits and preview size limits are documented in
[Network routes, transfers and SSHFS](network-storage.md).

Changing the interface language keeps an open preview and its existing file
connection. Audio/video position and player settings, and PDF page and zoom,
remain in place while the controls and supported error messages are translated.

## Searching open work

Press F1 and type `> ` to find commands, or `% ` to search file contents. The scope
selector offers directories from file panels and open editors, including an
editor's parent directory when no file panel is open. You can also choose a local
folder. Content search uses open editor text in place of that file's saved
contents, so unsaved edits are searchable without saving them. Choosing a matching
buffer result returns to that editor and line. Local Windows drive and UNC paths
are compared across slash direction and letter case; remote paths retain case
and literal backslashes.

## Moving file panels

To move one side of the file manager into its own group, drag its grip to a
workspace edge, another group's body, or a position in its tab strip. An edge
creates a split; the center or tab strip adds a tab to that group. Splitting
keeps the panel's previous width or height where the available space allows.
Dragging outside a drop target or pressing Esc leaves the original panel intact.

## Dropping files and folders

When you drag items into the list, **Current folder** fills the right third
from just below the header to the bottom of the visible list. It stays in view
as you scroll or hover over a folder on the left. Drop on the left two thirds
of a folder row to put items inside that folder. Drop anywhere on a file row
or in empty list space to use the current directory. In column view, each
column has its own current directory.

Check the operation and path at the bottom of the pane before releasing. A
prohibition symbol marks a destination that cannot accept the items.

## Copying files

Copies from the file browser and plugin copy commands use the background task
engine. Same-host folder merges and moves also appear there while the server-side
rename sequence runs. Open **Background tasks** to see progress, apply a speed limit or cancel.
Existing destination files remain intact while a new file is staged; publication
happens after the data and file close have completed. Cancelling cleans unpublished
staging files and retains the source and any files already committed. A directory
copy commits individual files; it is not a transaction for the entire directory.

Pause and cancel interrupt read-only metadata waits during directory preparation
and do not wait for a source handle to close before any writes have started.
Already sent directory creation requests continue waiting for confirmation in
the background, without holding up Pause or Cancel. Write requests still need
their results settled before stopping safely; an unresponsive connection can
therefore leave a writing task temporarily stopping.

Within the same SSH session, optimized copies use the server's supported
`copy-data` extension without relaying file data through this computer. Other
copies use the normal transfer pipeline. Global upload and download limits apply
to bytes relayed through this computer. Local and server-side copies still obey
their individual task limits without consuming the global network allowance.

### Items with the same name

When an upload, download, paste or drop finds matching names in the destination,
the file browser lists those names and shows how many items conflict and how many
remain. Choose **Skip existing and continue** to process the remaining items.
Skipped items stay at the source, including items you cut or dragged to move.
If every item conflicts, skipping leaves the whole selection in place.

**Replace** applies to the listed destinations. It replaces matching files and
merges matching folders. A conflict at another destination that appears after
the check is reported as an error. **Cancel** leaves the entire batch untouched.

## Symbolic links

When a source contains a symbolic link, choose **Preserve link**, **Copy target contents**
or **Skip**. Preserving keeps the stored target text, including relative and broken links.
Copying target contents reads the resolved source within the current authorization.
Cycles and source/destination overlaps stop following that link. Plugin transfers also
keep followed targets within the originally selected source tree.

The **Apply this choice to all links in this batch** switch covers one paste, drop or
upload operation. Saved choices remain with paused tasks. A new operation asks again.
In transfer settings, **Before copying** is the default and finishes batch questions
before destination writes. **While copying** asks when each link is reached. Open
**Review symbolic link** in the task to reopen a dismissed question.

Unavailable choices are disabled. If the destination cannot create a link, the task
asks again without silently switching to copying target contents. Windows link creation
may require Developer Mode or appropriate privileges. Skipped paths appear in the task
summary, which displays at most 100 paths. Preserve existing destination link protections
by copying into ordinary destination directories.

An interrupted link publication can retain an uncertain staging entry. The task reports
its exact path and keeps the recovery record for review. Tunnelde does not infer ownership
from a pathname or automatically delete an uncertain entry. Directory transfers publish
individual entries, so earlier completed files remain after a later failure.

## Copy-based directory moves on Windows

Local directory moves that need copying use the background task engine. The
source inventory, destination directory identities and verified file copies are
recorded separately. All files are copied and checked before source removal
begins, and the recovery journal is flushed before that boundary.

After an interruption, Resume checks the recorded identities and full file
contents. Once source removal has begun, it continues verification and cleanup
without restarting the copy phase. Changed or replaced files are retained for
review. Newly added source entries are retained; a source directory is removed
only when it is empty. This is a sequence of verified file moves, rather than an
atomic transaction for the whole directory.

Copy-based moves detect Windows named data streams on source files and
directories and retain those sources, since the transfer pipeline does not copy
these streams. Use a native filesystem move or a stream-preserving tool for them.

This recovery applies to Windows local paths. Remote directory moves that would
require copying and deleting remain restricted; ordinary moves within one remote
host still use server-side rename.

## Failed remote moves

When pasting a cut folder over an existing folder on the same host, confirming
replacement merges their contents using server-side renames. Existing destination
items with other names remain in place. New subfolders move as a whole; matching
files are replaced atomically when the server supports OpenSSH's rename extension.
The extension is checked before any item moves. File/folder type conflicts also
stop the operation before any mutation.

A merge is a sequence of moves, not a transaction for the whole tree. A failure
leaves already moved items at the destination and keeps the remaining source
items in the cut selection. Refresh and paste again to move those remaining items.
Source folders are removed only when empty, so newly added items are retained.
Observed directory substitutions and newly appearing destination conflicts stop
the merge. SFTP cannot lock pathname checks and renames against other writers;
avoid concurrently renaming the folders involved. Merges are bounded to 100,000
operations and 128 nested levels.

Cut/paste within one remote host uses a server-side rename, avoiding a round trip
through this computer. A server may reject a rename between different mount points.
SFTP status 4 (`Failure`) is a general failure and does not identify its cause;
destination conflicts and server restrictions can also produce it.

Failed moves report both paths and preserve the server's available explanation.
Use **Open original log** in the error notification for the structured details.
The failed item remains in the cut selection; successful items in the same batch
are removed from it. Refresh both locations before retrying after a lost connection,
because a missing reply cannot prove whether the server completed the operation.
An unspecified failure does not trigger an automatic copy-and-delete retry.

## Interrupted temporary-directory creation

Transfers record whether a private remote staging directory was created and
acknowledged. If its creation reply is lost, the task keeps the recovery record
and displays the exact staging path for review. A missing or currently empty
path cannot prove that an already sent request will not create it later.
Resume and automatic cleanup do not reuse or forget that uncertain directory.
When you resume, the original transfer can use a fresh temporary directory after
the old request has been durably retained as a separate **Temporary directory**
task. Clearing the original transfer does not clear this recovery task. Its exact
host and directory remain visible after restart; it has no transfer progress or
Resume action. Retrying cleanup does not require a connection while its result
is unknown or explicitly rejected.
Previously saved unprepared records without creation state receive the same
conservative treatment. Acknowledged directories retain normal cleanup and
resume behavior. Source files and completed destination files are preserved.

While the application remains running, Pause and Cancel return without discarding
the pending creation reply. Success or an explicit rejection updates the matching
directory's recovery record. Cancelled tasks automatically retry cleanup; paused
tasks can be resumed. After connection loss or application exit, the old request's
outcome may remain unknown. The task explicitly reports unconfirmed directory
creation; manually removing the directory does not prove the old request has ended.

A late success updates only its original directory's recovery task. Cleanup then
requires the original host and only removes an empty private directory; files,
symbolic links and unexpected permissions are preserved. An explicit rejection
clears the recovery record without touching the remote path, which may belong to
someone else. A retry after rejection always uses a fresh directory name.
At most eight retained directories are allowed per original transfer and 128
across the application. Reaching a limit preserves the current records and stops
another generation; it never silently deletes recovery information. Requests
whose final result was lost still need authoritative settlement before cleanup.

## Docked preview

Choose **Dock preview** in Quick Look to keep a preview beside your files. Drag
its title or tab to move it, and drag the shared divider to resize it. **Open in
Quick Look** returns to the dialog from the labelled action at the right of the
workspace tab bar. Closing the panel releases the file while remembering its
position and size. Use F1 → **Show file preview panel** to reopen its empty slot;
preview another file with Space.

## Recover unsaved edits

**Settings → Editor → Recover unsaved edits after restart** is on by default on
each device. Existing saved choices are preserved, including an explicit off
setting. Recovery stores unsaved text and its original contents in the application
database without encryption. Save files explicitly to update their original contents.
This device preference is excluded from exported settings and profiles. Moving the
database storage location also moves recovery records. Turning recovery off removes the
records, although old database pages and backups may retain copies.

The application checkpoints edits after a short idle interval. Closing the main
window, reloading, restarting from the UI, and installing an update wait for the
current checkpoint; a failed checkpoint keeps the window open on ordinary close.
Tray **Quit** and **Restart** first restore the window and use the same confirmation
and checkpoint flow, including when the lightweight background mode released the
WebView. Cancelling keeps the application running; a failed checkpoint prevents
the action. An abrupt process exit may lose the latest uncheckpointed edits.
Closing an individual dirty tab still asks before discarding it.

After restart, recovered drafts reopen without changing the original files, even
when workspace restoration is disabled. Remote drafts stay offline until you
connect to their original destination. File changes are checked before reconnect
or save; resolve a conflict explicitly before replacing newer contents. Draft
recovery never replays an interrupted save whose result is unknown.

Recovery holds up to 40 drafts, with at most 128 KiB of UTF-8 text and 128 KiB of
original contents per draft. A rejected, unreadable, or conflicting checkpoint
preserves the previous record and reports an error rather than replacing it.
