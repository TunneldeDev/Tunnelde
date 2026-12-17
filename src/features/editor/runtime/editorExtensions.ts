import type { EditorState } from "@codemirror/state";
import { Text, Transaction } from "@codemirror/state";

import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

import "../components/CodeEditorSurface.css";

import type { EditorSelectionSnapshot } from "@/store/editors";

import type { EditorToken } from "../components/CodeEditorSurface";
import { editorTextMap, editorToSource, sourceToEditor, type EditorTextMap } from "./editorText";

export function direction(anchor: number, head: number): "forward" | "backward" | "none" {
  if (anchor === head) return "none";
  return anchor < head ? "forward" : "backward";
}

export function editorSelectionSnapshot(
  state: EditorState,
  view: EditorView,
): EditorSelectionSnapshot {
  const range = state.selection.main;
  return {
    start: range.from,
    end: range.to,
    direction: direction(range.anchor, range.head),
    scrollTop: view.scrollDOM.scrollTop,
    scrollLeft: view.scrollDOM.scrollLeft,
  };
}

export function clampSelection(
  selection: EditorSelectionSnapshot,
  length: number,
): EditorSelectionSnapshot {
  const end = Math.max(0, Math.min(length, selection.end));
  const start = Math.max(0, Math.min(end, selection.start));
  return {
    start,
    end,
    direction: selection.direction,
    ...(selection.scrollTop === undefined ? {} : { scrollTop: selection.scrollTop }),
    ...(selection.scrollLeft === undefined ? {} : { scrollLeft: selection.scrollLeft }),
  };
}

/** Preserve exact source text, including CRLF, while CM represents lines internally. */
export function editorText(content: string | EditorTextMap): Text {
  const map = typeof content === "string" ? editorTextMap(content) : content;
  return Text.of(map.normalized.split("\n"));
}

export function toEditorSelection(
  selection: EditorSelectionSnapshot,
  map: EditorTextMap,
): EditorSelectionSnapshot {
  return {
    ...selection,
    start: sourceToEditor(map, selection.start),
    end: sourceToEditor(map, selection.end),
  };
}

export function toSourceSelection(
  selection: EditorSelectionSnapshot,
  map: EditorTextMap,
): EditorSelectionSnapshot {
  return {
    ...selection,
    start: editorToSource(map, selection.start),
    end: editorToSource(map, selection.end),
  };
}

export function transactionInputType(transaction: Transaction): string {
  const userEvent = transaction.annotation(Transaction.userEvent) ?? "";
  if (userEvent === "input.indent" || userEvent === "indent" || userEvent === "delete.dedent")
    return "insertReplacementText";
  if (userEvent === "delete.cut") return "deleteByCut";
  if (userEvent === "delete.forward") return "deleteContentForward";
  if (userEvent === "delete.backward") return "deleteContentBackward";
  if (userEvent.startsWith("delete")) return "insertReplacementText";
  if (userEvent === "input.type" || userEvent.startsWith("input.type.")) return "insertText";
  if (userEvent === "input.paste") return "insertFromPaste";
  if (userEvent === "input.drop") return "insertFromDrop";
  let insertedNewline = false;
  transaction.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
    if (inserted.toString().includes("\n")) insertedNewline = true;
  });
  if (insertedNewline) return "insertParagraph";
  return "insertReplacementText";
}

export const tokenDecorations = new Map<string, Decoration>();

export function decorationFor(type: string) {
  let decoration = tokenDecorations.get(type);
  if (!decoration) {
    const safe = type.replace(/[^a-z0-9_-]/gi, "");
    decoration = Decoration.mark({ class: `cm-editor-token-${safe || "text"}` });
    tokenDecorations.set(type, decoration);
  }
  return decoration;
}

export const searchPanelTheme = EditorView.theme({
  // A find panel belongs to the editor surface. Keep it below application
  // popovers, which are portalled above the workbench (for example encoding).
  ".cm-panels": {
    zIndex: "2",
    background: "var(--td-panel)",
    color: "var(--td-text)",
    borderColor: "var(--td-border)",
  },
  ".cm-panel.cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px 8px",
    padding: "8px 42px 8px 8px",
    background: "var(--td-panel)",
    borderBottom: "1px solid var(--td-border)",
    fontFamily: "var(--td-ui-font)",
    fontSize: "11.5px",
    lineHeight: "1.45",
    userSelect: "none",
  },
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": {
    margin: "0",
  },
  ".cm-panel.cm-search .cm-textfield": {
    flex: "1 1 180px",
    width: "auto",
    minWidth: "120px",
    maxWidth: "320px",
    height: "26px",
    padding: "0 8px",
    border: "1px solid var(--td-border)",
    borderRadius: "var(--td-radius-sm)",
    background: "var(--td-elevated)",
    color: "var(--td-text)",
    fontFamily: "var(--td-mono)",
    fontSize: "12px",
    userSelect: "text",
  },
  ".cm-panel.cm-search .cm-textfield:hover": {
    borderColor: "var(--td-border-strong)",
  },
  ".cm-panel.cm-search .cm-textfield:focus": {
    outline: "none",
    borderColor: "var(--td-accent)",
    boxShadow: "var(--td-focus)",
  },
  ".cm-panel.cm-search .cm-button": {
    height: "26px",
    padding: "0 9px",
    border: "1px solid var(--td-border)",
    borderRadius: "var(--td-radius-sm)",
    background: "var(--td-elevated)",
    color: "var(--td-text)",
    fontFamily: "var(--td-ui-font)",
    fontSize: "11.5px",
    fontWeight: "500",
    lineHeight: "1",
    whiteSpace: "nowrap",
  },
  ".cm-panel.cm-search .cm-button:hover": {
    borderColor: "var(--td-border-strong)",
    background: "var(--td-raised)",
  },
  ".cm-panel.cm-search .cm-button:active": {
    background: "var(--td-active)",
  },
  ".cm-panel.cm-search label": {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    color: "var(--td-muted)",
    fontSize: "11.5px",
    whiteSpace: "nowrap",
    cursor: "default",
    userSelect: "none",
  },
  ".cm-panel.cm-search input[type=checkbox]": {
    appearance: "none",
    display: "grid",
    placeContent: "center",
    flex: "0 0 14px",
    width: "14px",
    height: "14px",
    margin: "0",
    border: "1px solid var(--td-border-strong)",
    borderRadius: "3px",
    background: "var(--td-elevated)",
    color: "var(--td-accent-foreground, #fff)",
    cursor: "default",
  },
  ".cm-panel.cm-search input[type=checkbox]:checked": {
    borderColor: "var(--td-accent)",
    background: "var(--td-accent)",
  },
  ".cm-panel.cm-search input[type=checkbox]:checked::after": {
    content: '""',
    width: "7px",
    height: "4px",
    borderLeft: "1.5px solid currentColor",
    borderBottom: "1.5px solid currentColor",
    transform: "rotate(-45deg) translateY(-1px)",
  },
  ".cm-panel.cm-search input[type=checkbox]:focus-visible": {
    outline: "none",
    boxShadow: "var(--td-focus)",
  },
  ".cm-panel.cm-search [name=close]": {
    position: "absolute",
    top: "6px",
    right: "7px",
    display: "grid",
    placeItems: "center",
    width: "28px",
    height: "28px",
    padding: "0",
    border: "1px solid transparent",
    borderRadius: "var(--td-radius-sm)",
    background: "transparent",
    color: "var(--td-muted)",
    fontFamily: "var(--td-ui-font)",
    fontSize: "18px",
    lineHeight: "1",
    cursor: "default",
  },
  ".cm-panel.cm-search [name=close]:hover": {
    borderColor: "var(--td-border)",
    background: "var(--td-hover)",
    color: "var(--td-text)",
  },
  ".cm-panel.cm-search [name=close]:active": {
    background: "var(--td-active)",
  },
});

export function tokenSet(
  tokens: readonly EditorToken[],
  map: EditorTextMap,
  range?: { from: number; to: number },
): DecorationSet {
  const ranges: ReturnType<Decoration["range"]>[] = [];
  for (const token of tokens) {
    if (
      token.start < 0 ||
      token.end > map.source.length ||
      token.start >= token.end ||
      (range && (token.start < range.from || token.end > range.to))
    )
      continue;
    const from = sourceToEditor(map, token.start);
    const to = sourceToEditor(map, token.end);
    if (from < 0 || to > map.normalized.length || from >= to) continue;
    ranges.push(decorationFor(token.type).range(from, to));
  }
  return Decoration.set(ranges, true);
}
