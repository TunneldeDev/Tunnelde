# Editor syntax highlighting

[简体中文](../../../../zh-cn/development/plugins/editor/editor-syntax.md) · [Editor commands](editor-plugins.md)

Plugin syntax highlighting is experimental. It colors code inside open editor
documents and source file previews; it does not decorate file-list rows and it
never modifies the document. The CodeMirror editor remains the only editing and accessibility surface. The
host converts validated semantic tokens into CodeMirror `Decoration.mark`
ranges. Without a usable result, ordinary unstyled editor text remains visible.

## Manifest contribution

A command declares `editor.syntax: true` and the extensions it handles. A
syntax-only command requires `editor.read`, not `editor.write`:

```json
{
  "permissions": ["editor.read"],
  "commands": [
    {
      "id": "highlight",
      "title": "Highlight source",
      "editor": { "extensions": ["ts", "tsx"], "syntax": true }
    }
  ]
}
```

The permission rules remain conservative:

| Editor declaration                     | Required permissions          |
| -------------------------------------- | ----------------------------- |
| `syntax: true`, no `format`            | `editor.read`                 |
| `format: true`                         | `editor.read`, `editor.write` |
| legacy editor command, no `syntax`     | `editor.read`, `editor.write` |
| both `syntax: true` and `format: true` | `editor.read`, `editor.write` |

Opening a matching document or source preview prefers a running syntax-only
provider. If none is running, the host starts the first eligible provider with
existing grants for all its permissions, including `editor.read`. Disabled and
manually stopped providers are skipped. Restricted mode or missing grants leave
the text plain. Once activated, a syntax provider stays resident until explicit stop,
disablement, revocation, restricted mode or application shutdown. Window blur and
idle time do not retire it. Returning to a visible window or focusing it retries
an unchanged document/preview through the same provider selection and grants;
hidden-window focus events do not wake providers. Retirement alone does not loop
activation, and manual stops and exhausted automatic starts remain respected.

## Command contract

Input:

```json
{
  "source": "const answer = 42;",
  "document": {
    "tabId": "editor:...",
    "documentId": "...",
    "version": 3,
    "path": "/project/main.ts",
    "name": "main.ts"
  },
  "extensions": ["ts"],
  "_locale": "en-US"
}
```

Output:

```json
{
  "tokens": [
    { "start": 0, "end": 5, "type": "keyword" },
    { "start": 15, "end": 17, "type": "number" }
  ]
}
```

Offsets are half-open UTF-16 code-unit ranges in the exact input `source`.
They must be in bounds, cannot split a surrogate pair, and must be ascending and
non-overlapping. Results allow at most 16,384 tokens and 128 KiB serialized.
Token types are limited to `keyword`, `string`, `number`, `comment`, `type`,
`function`, `property`, `operator`, `punctuation`, `variable`, `constant` and
`invalid`. The host maps these types to its own `cm-editor-token-*` decoration
classes and theme colors. Plugin-provided HTML, CSS, class names or arbitrary
properties are rejected.

Function identifiers, properties and variables (including parameters emitted as
`variable`) have visible theme colors rather than the ordinary text color. These
colors apply equally to editor buffers and source previews in light/dark themes;
forced-colors mode keeps system text colors. Token classification remains the
provider's responsibility; the host does not infer identifiers in unstyled text.

Small documents up to 128 KiB UTF-8 receive their source inline. Larger
documents use a bounded visible-window request: the host supplies the exact
document identity/version and a window of at most 32K UTF-16 units, without
sending the full source. The provider may read that window through the existing
`editor.readRange` API, at most 16K UTF-16 units per call and under the same
`editor.read` grant. Window responses contain tokens relative to the window; the
host projects them to absolute offsets. No RPC limit is raised.

Highlighting is debounced after edits and requests only a settled visible window
for large documents. It is not a whole-document correctness claim: a comment or
template that starts before the visible window may be classified from visible
fragments only. Requests are cancelled or discarded when the document
identity/version, provider package, runtime, permission grant or editor tab
changes. A provider error or timeout keeps any still-valid colors, or leaves
plain text when no valid result exists.

## Source file previews

Quick Look, docked and detached file previews use the same semantic-token colors
and CodeMirror surface in read-only mode. Local files and SSH files are supported;
Markdown uses highlighting in **Show source** mode. The rendered Markdown view
keeps its existing presentation.

Previews use the same provider selection and activation rules. Each request
uses `mode: "inline"` with a bounded text fragment of at most 32K UTF-16 units,
subject to the existing 128 KiB source and 256 KiB request limits. Token offsets
are relative to that fragment. Preview document identifiers are ephemeral and
are **not** editor buffers: providers must tokenize the supplied `source` rather
than call `editor.readRange` for a preview identifier. No new plugin permission
or plugin release is needed for providers that implement the inline contract.

Nearby scrolling reuses a buffered range; a pending or failed replacement keeps
the last valid colors at their original offsets. Closing/replacing the preview,
stopping the provider or revoking its grant cancels or discards pending results.
Detached windows request highlighting through the current native panel lease;
they never start a second plugin runtime. Selection and scroll are restored
across panel moves without putting source text or tokens in the view capsule.

## Rendering and editing guarantees

The CodeMirror host owns selection, caret, undo/redo, IME composition, line
numbers, word wrap and native browser scrolling. Plugin tokens never replace
the document text or supply markup. Decoration classes use the host-owned
`cm-editor-token-*` vocabulary; forced-colors mode keeps readable system text.

The [`syntax-basic` example in the plugin SDK](https://github.com/TunneldeDev/Tunnelde-plugin-sdk/tree/main/examples/syntax-basic)
is a deliberately lightweight tokenizer for common source files, not a complete
language parser or language server. Production providers should implement the
same bounded semantic-token contract with a real parser if they need exact
language semantics.

<a id="rule-editor-syntax-lifetime"></a>

> !rule-id `editor-syntax-lifetime`
>
> Fence syntax scheduling to live requests, preserve active-slot capacity and fall back when a provider is revoked.
>
> - !check [web-tests](../../../../../tests/features/editor/syntax/editorSyntaxSchedulerIntegration.test.ts)
>   - !case `bounds real calls across repeated edits and highlights the latest state`
>   - !case `does not free the active slot on unmount and can resume after remount`
>
> - !check [web-tests](../../../../../tests/features/editor/syntax/editorSyntaxProviderFallback.test.ts)
>   - !case `skips a revoked first provider and invokes an authorized second`
