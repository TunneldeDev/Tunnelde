# Native panel acceptance snapshot

The main window exposes a redacted panel diagnostics snapshot through **About >
Copy panel diagnostics**. Save the copied JSON and validate it with:

```sh
pnpm qa:panel-diagnostics /path/to/panel-diagnostics.json
```

The validator checks the exact build SHA, platform/architecture, monitor and
window scale factors, panel ownership, pending moves and drag trace IDs. It
rejects document IDs, drag tokens, permissions, credentials and other sensitive
keys. A valid snapshot is diagnostic evidence, not proof of physical input or
installed-app acceptance.

## Physical input matrix

Run the following on real Windows and Linux machines and record the snapshot plus
the move/drag trace IDs for each case:

1. Capture and release a pointer inside one window.
2. Drag across overlapping windows and outside every registered window.
3. Drop onto an existing window and onto empty desktop space.
4. Repeat with negative monitor coordinates, multiple displays and mixed DPI.
5. Record the build SHA, monitor scale list, resolved target and final panel
   ownership after the move.

Keep the source panel and resources intact when the move is rejected. Do not
weaken native ownership checks to make a synthetic input pass.

## SSH/FUSE and detached panels

For installed-build checks, record the build SHA, native diagnostic event IDs and
the final session/mount ownership. A copied panel snapshot covers window and
panel topology only; it does not establish SSH authentication, FUSE continuity,
cleanup, or the intermittent detached-panel scenario by itself.
