import { SETTINGS_EDITOR_PATH } from "./settingsDocument";
import { isIpcError, type TextEncoding } from "@/lib/api/types";
import type { EditorDraft } from "@/lib/editor/recovery/contracts";
import { createFileReadResource, type FileReadResource } from "@/lib/files/resources/read";
import { useEditors, type EditorEntry } from ".";

export const versions = new Map<string, symbol>();
const RETRYABLE_DECODE_ERRORS = ["sftp.binaryFile", "sftp.unsupportedEncoding"];
export function isDecodeError(error: unknown) {
  return isIpcError(error) && RETRYABLE_DECODE_ERRORS.includes(error.message);
}
/** A draft can differ from disk in text or in its selected output format. */
function hasPendingFormat(entry: EditorEntry) {
  return (
    (entry.baselineEncoding !== undefined &&
      entry.baselineEncoding !== (entry.encoding ?? "utf-8")) ||
    (entry.baselineBom !== undefined && entry.baselineBom !== (entry.bom ?? false))
  );
}
export function editorHasPendingChanges(entry: EditorEntry) {
  return entry.content !== entry.baseline || hasPendingFormat(entry);
}

export const saves = new Map<string, { version: symbol; operation: Promise<boolean> }>();
export const reads = new Map<string, FileReadResource>();
export function cancelRead(tabId: string) {
  const resource = reads.get(tabId);
  reads.delete(tabId);
  resource?.scope.dispose();
}
export function beginRead(tabId: string, sessionId: string | null, path: string) {
  cancelRead(tabId);
  const resource = createFileReadResource(
    path,
    sessionId === null ? { kind: "local" } : { kind: "remote", sessionId },
  );
  reads.set(tabId, resource);
  return resource;
}
export function finishRead(tabId: string, resource: FileReadResource) {
  if (reads.get(tabId) === resource) reads.delete(tabId);
  resource.scope.dispose();
}
export type EditorSelectionDirection = "forward" | "backward" | "none";
export interface EditorSelectionSnapshot {
  start: number;
  end: number;
  direction: EditorSelectionDirection;
  scrollTop?: number;
  scrollLeft?: number;
}

export interface EditorHistoryItem {
  content: string;
  selection: EditorSelectionSnapshot | null;
}

interface EditHistory {
  undo: EditorHistoryItem[];
  redo: EditorHistoryItem[];
  typedAt: number;
  lastInputType: string | null;
  lastAfter: EditorHistoryItem | null;
}

interface PendingInput {
  documentId?: string;
  content: string;
  inputType: string;
  selection: EditorSelectionSnapshot | null;
}

interface CompositionInput {
  documentId?: string;
  before: EditorHistoryItem;
  final: EditorHistoryItem;
}

interface PendingSelectionRestore {
  documentId: string;
  version: number;
  content: string;
  selection: EditorSelectionSnapshot;
}

const histories = new Map<string, EditHistory>();
export const selections = new Map<string, EditorSelectionSnapshot>();
export const pendingInputs = new Map<string, PendingInput>();
export const compositions = new Map<string, CompositionInput>();
const selectionRestores = new Map<string, PendingSelectionRestore>();

/** Only native in-memory tray checkpoints retain undo text; never persist it on disk. */
export interface EditorHistoryCheckpoint {
  documentId: string;
  undo: Array<EditorHistoryItem | string>;
  redo: Array<EditorHistoryItem | string>;
}

export function cloneSelection(
  selection: EditorSelectionSnapshot | null,
): EditorSelectionSnapshot | null {
  return selection ? { ...selection } : null;
}

export function cloneHistoryItem(item: EditorHistoryItem): EditorHistoryItem {
  return { content: item.content, selection: cloneSelection(item.selection) };
}

function sameSelection(
  left: EditorSelectionSnapshot | null,
  right: EditorSelectionSnapshot | null,
): boolean {
  return (
    left === right ||
    (!!left &&
      !!right &&
      left.start === right.start &&
      left.end === right.end &&
      left.direction === right.direction)
  );
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function normalizeSelection(
  value: unknown,
  contentLength: number,
): EditorSelectionSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const selection = value as Record<string, unknown>;
  if (!Number.isInteger(selection.start) || !Number.isInteger(selection.end)) return null;
  const direction = selection.direction;
  if (direction !== "forward" && direction !== "backward" && direction !== "none") return null;
  const end = Math.max(0, Math.min(contentLength, selection.end as number));
  const start = Math.max(0, Math.min(end, selection.start as number));
  const scrollTop = finite(selection.scrollTop);
  const scrollLeft = finite(selection.scrollLeft);
  return {
    start,
    end,
    direction,
    ...(scrollTop === undefined ? {} : { scrollTop }),
    ...(scrollLeft === undefined ? {} : { scrollLeft }),
  };
}

function commonAffixes(from: string, to: string) {
  let prefix = 0;
  const limit = Math.min(from.length, to.length);
  while (prefix < limit && from.charCodeAt(prefix) === to.charCodeAt(prefix)) prefix += 1;
  let suffix = 0;
  while (
    suffix < limit - prefix &&
    from.charCodeAt(from.length - suffix - 1) === to.charCodeAt(to.length - suffix - 1)
  )
    suffix += 1;
  return { prefix, suffix };
}

export function diffSelection(from: string, to: string): EditorSelectionSnapshot {
  const { prefix, suffix } = commonAffixes(from, to);
  const end = Math.max(prefix, to.length - suffix);
  return { start: prefix, end, direction: end === prefix ? "none" : "forward" };
}

/** Keep caret/range ownership when a formatter replaces the buffer. */
function replacementSelection(
  from: string,
  to: string,
  selection: EditorSelectionSnapshot | null,
): EditorSelectionSnapshot {
  const { prefix, suffix } = commonAffixes(from, to);
  const map = (offset: number) => {
    if (offset <= prefix) return offset;
    if (offset >= from.length - suffix) return to.length - (from.length - offset);
    // Inside the changed span, retain the logical line/column where possible.
    const lines = from.slice(prefix, offset).split("\n");
    let start = prefix;
    for (let line = 1; line < lines.length; line++) {
      const next = to.indexOf("\n", start);
      if (next < 0) return Math.min(start, to.length - suffix);
      start = next + 1;
    }
    const end = to.indexOf("\n", start);
    return Math.min(
      start + (lines.at(-1)?.length ?? 0),
      end < 0 ? to.length : end,
      to.length - suffix,
    );
  };
  if (!selection) return { start: prefix, end: prefix, direction: "none" };
  const start = map(selection.start);
  const end = Math.max(start, map(selection.end));
  return { ...selection, start, end, direction: start === end ? "none" : selection.direction };
}

function breakCoalescing(history: EditHistory | undefined) {
  if (!history) return;
  history.typedAt = 0;
  history.lastInputType = null;
  history.lastAfter = null;
}

export function clearEditorTransients(tabId: string, clearSelection = false) {
  pendingInputs.delete(tabId);
  compositions.delete(tabId);
  selectionRestores.delete(tabId);
  if (clearSelection) selections.delete(tabId);
}

export function clearEditorHistory(tabId: string) {
  histories.delete(tabId);
  clearEditorTransients(tabId, true);
}

function normalizeCheckpointItem(value: unknown): EditorHistoryItem | null {
  if (typeof value === "string") return { content: value, selection: null };
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.content !== "string") return null;
  if (item.selection === undefined || item.selection === null)
    return { content: item.content, selection: null };
  const selection = normalizeSelection(item.selection, item.content.length);
  return selection ? { content: item.content, selection } : null;
}

function normalizeCheckpointItems(value: unknown): EditorHistoryItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const normalized = normalizeCheckpointItem(item);
    return normalized ? [normalized] : [];
  });
}

export function editorHistorySnapshot(): Record<string, EditorHistoryCheckpoint> {
  return Object.fromEntries(
    [...histories].flatMap(([tabId, history]) => {
      const entry = useEditors.getState().entries[tabId];
      return entry?.documentId
        ? [
            [
              tabId,
              {
                documentId: entry.documentId,
                undo: history.undo.map(cloneHistoryItem),
                redo: history.redo.map(cloneHistoryItem),
              },
            ],
          ]
        : [];
    }),
  );
}

export function restoreEditorHistory(snapshot: Record<string, EditorHistoryCheckpoint> = {}) {
  histories.clear();
  pendingInputs.clear();
  compositions.clear();
  selectionRestores.clear();
  selections.clear();
  for (const [tabId, history] of Object.entries(snapshot)) {
    if (
      !history ||
      typeof history !== "object" ||
      typeof history.documentId !== "string" ||
      useEditors.getState().entries[tabId]?.documentId !== history.documentId
    )
      continue;
    const undo = normalizeCheckpointItems(history.undo);
    const redo = normalizeCheckpointItems(history.redo);
    trimHistory(undo);
    trimHistory(redo);
    histories.set(tabId, {
      undo,
      redo,
      typedAt: 0,
      lastInputType: null,
      lastAfter: null,
    });
  }
}

function trimHistory(items: EditorHistoryItem[]) {
  let size = items.reduce((sum, item) => sum + item.content.length * 2, 0);
  while (items.length > 50 || size > 4 * 1024 * 1024) size -= items.shift()!.content.length * 2;
}

export function coalescibleInputType(inputType: string): boolean {
  return (
    inputType === "insertText" ||
    inputType === "deleteContentBackward" ||
    inputType === "deleteContentForward"
  );
}

export function recordEdit(
  entry: EditorEntry,
  before: EditorHistoryItem,
  after: EditorHistoryItem,
  inputType: string,
  coalesce: boolean,
) {
  const history = histories.get(entry.tabId) ?? {
    undo: [],
    redo: [],
    typedAt: 0,
    lastInputType: null,
    lastAfter: null,
  };
  const now = Date.now();
  const merge =
    coalesce &&
    history.typedAt > 0 &&
    now - history.typedAt <= 750 &&
    history.lastInputType === inputType &&
    history.lastAfter?.content === before.content &&
    sameSelection(history.lastAfter.selection, before.selection);
  if (!merge) {
    history.undo.push(cloneHistoryItem(before));
    trimHistory(history.undo);
  }
  history.redo = [];
  history.typedAt = coalesce ? now : 0;
  history.lastInputType = coalesce ? inputType : null;
  history.lastAfter = cloneHistoryItem(after);
  histories.set(entry.tabId, history);
}

export function rememberEditorSelection(tabId: string, selection: EditorSelectionSnapshot | null) {
  const entry = useEditors.getState().entries[tabId];
  if (!entry) return;
  if (!selection) {
    selections.delete(tabId);
    breakCoalescing(histories.get(tabId));
    return;
  }
  const normalized = normalizeSelection(selection, entry.content.length);
  if (!normalized) return;
  selections.set(tabId, normalized);
  const history = histories.get(tabId);
  if (!history) return;
  if (history.lastAfter && sameSelection(history.lastAfter.selection, normalized)) {
    history.lastAfter = { content: history.lastAfter.content, selection: normalized };
  } else if (history.typedAt) breakCoalescing(history);
}

export function beginEditorInput(
  tabId: string,
  inputType: string,
  selection: EditorSelectionSnapshot | null,
) {
  const entry = useEditors.getState().entries[tabId];
  if (!entry || entry.loading || compositions.has(tabId)) return;
  rememberEditorSelection(tabId, selection);
  pendingInputs.set(tabId, {
    documentId: entry.documentId,
    content: entry.content,
    inputType,
    selection: cloneSelection(selections.get(tabId) ?? null),
  });
}

export function beginEditorComposition(tabId: string, selection: EditorSelectionSnapshot | null) {
  const entry = useEditors.getState().entries[tabId];
  if (!entry || entry.loading) return;
  pendingInputs.delete(tabId);
  rememberEditorSelection(tabId, selection);
  breakCoalescing(histories.get(tabId));
  const before = {
    content: entry.content,
    selection: cloneSelection(selections.get(tabId) ?? null),
  };
  compositions.set(tabId, {
    documentId: entry.documentId,
    before,
    final: cloneHistoryItem(before),
  });
}

export function endEditorComposition(
  tabId: string,
  selection: EditorSelectionSnapshot | null = null,
) {
  const composition = compositions.get(tabId);
  if (!composition) return;
  compositions.delete(tabId);
  const entry = useEditors.getState().entries[tabId];
  if (
    !entry ||
    (composition.documentId && entry.documentId && composition.documentId !== entry.documentId)
  )
    return;
  const finalSelection =
    normalizeSelection(selection, entry.content.length) ??
    cloneSelection(selections.get(tabId) ?? null) ??
    diffSelection(composition.before.content, entry.content);
  const final = { content: entry.content, selection: finalSelection };
  rememberEditorSelection(tabId, finalSelection);
  if (entry.content !== composition.before.content) {
    recordEdit(entry, composition.before, final, "insertCompositionText", false);
  }
}

export function peekEditorSelectionRestore(
  tabId: string,
  documentId: string,
  version: number,
  content: string,
): EditorSelectionSnapshot | null {
  const request = selectionRestores.get(tabId);
  if (
    !request ||
    request.documentId !== documentId ||
    request.version !== version ||
    request.content !== content
  )
    return null;
  return cloneSelection(request.selection);
}

export function consumeEditorSelectionRestore(
  tabId: string,
  documentId: string,
  version: number,
  content: string,
): EditorSelectionSnapshot | null {
  const request = selectionRestores.get(tabId);
  if (!request) return null;
  selectionRestores.delete(tabId);
  if (
    request.documentId !== documentId ||
    request.version !== version ||
    request.content !== content
  )
    return null;
  return cloneSelection(request.selection);
}

export function queueSelectionRestore(
  tabId: string,
  entry: Pick<EditorEntry, "documentId" | "version">,
  content: string,
  selection: EditorSelectionSnapshot | null,
) {
  if (!entry.documentId || entry.version === undefined || !selection) return;
  selectionRestores.set(tabId, {
    documentId: entry.documentId,
    version: entry.version,
    content,
    selection: cloneSelection(selection)!,
  });
}

export interface EditorDocument {
  tabId: string;
  documentId: string;
  version: number;
  path: string;
  name: string;
  content: string;
  dirty: boolean;
}

export interface EditorDiskVersion {
  content: string;
  encoding: TextEncoding;
  bom: boolean;
}

/** Upgrade an older window checkpoint lazily, without exposing internal editor state. */
export function editorDocument(tabId: string): EditorDocument | null {
  let entry = useEditors.getState().entries[tabId];
  if (!entry || entry.loading || entry.error || entry.disconnected) return null;
  if (!entry.documentId || entry.version === undefined) {
    entry = { ...entry, documentId: crypto.randomUUID(), version: 0 };
    const upgraded = entry;
    useEditors.setState((state) => ({ entries: { ...state.entries, [tabId]: upgraded } }));
  }
  return {
    tabId,
    documentId: entry.documentId!,
    version: entry.version!,
    path: entry.path,
    name: entry.name,
    content: entry.content,
    dirty: editorHasPendingChanges(entry),
  };
}

export function replaceEditorDocument(
  document: Pick<EditorDocument, "tabId" | "documentId" | "version">,
  text: string,
) {
  const entry = useEditors.getState().entries[document.tabId];
  if (
    !entry ||
    entry.loading ||
    entry.error ||
    entry.disconnected ||
    entry.documentId !== document.documentId ||
    entry.version !== document.version
  )
    throw new Error("editor.documentChanged");
  if (entry.content !== text) {
    const before = {
      content: entry.content,
      selection: cloneSelection(selections.get(entry.tabId) ?? null),
    };
    const afterSelection = replacementSelection(entry.content, text, before.selection);
    const after = { content: text, selection: afterSelection };
    clearEditorTransients(entry.tabId);
    recordEdit(entry, before, after, "insertReplacementText", false);
    const replaced = {
      ...entry,
      content: text,
      documentId: entry.documentId ?? crypto.randomUUID(),
      version: document.version + 1,
    };
    selections.set(entry.tabId, normalizeSelection(afterSelection, text.length)!);
    queueSelectionRestore(entry.tabId, replaced, text, afterSelection);
    useEditors.setState((state) => ({
      entries: { ...state.entries, [entry.tabId]: replaced },
    }));
  }
  return editorDocument(entry.tabId)!;
}

export function undoEditorEdit(tabId: string, redo = false): boolean {
  const entry = useEditors.getState().entries[tabId];
  const history = histories.get(tabId);
  if (!entry || entry.loading || entry.error || !history) return false;
  const source = redo ? history.redo : history.undo;
  const item = source.pop();
  if (!item) return false;
  const currentSelection = cloneSelection(selections.get(tabId) ?? null);
  const target = redo ? history.undo : history.redo;
  target.push({ content: entry.content, selection: currentSelection });
  trimHistory(target);
  clearEditorTransients(tabId);
  breakCoalescing(history);
  const restoredSelection = item.selection
    ? cloneSelection(item.selection)!
    : diffSelection(entry.content, item.content);
  const restored = {
    ...entry,
    content: item.content,
    documentId: entry.documentId ?? crypto.randomUUID(),
    version: (entry.version ?? 0) + 1,
  };
  selections.set(tabId, normalizeSelection(restoredSelection, item.content.length)!);
  queueSelectionRestore(tabId, restored, item.content, restoredSelection);
  useEditors.setState((state) => ({
    entries: { ...state.entries, [tabId]: restored },
  }));
  return true;
}

export function fileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function restoreEditorDraft(tabId: string, draft: EditorDraft): void {
  if (useEditors.getState().entries[tabId]) return;
  versions.set(tabId, Symbol());
  const remote = draft.source.kind === "remote";
  const settings = draft.source.kind === "settings";
  useEditors.setState((state) => ({
    entries: {
      ...state.entries,
      [tabId]: {
        tabId,
        sessionId: remote ? "recovered" : null,
        ...(settings ? { origin: { kind: "settings" as const } } : {}),
        path: settings ? SETTINGS_EDITOR_PATH : draft.path,
        name: settings ? "settings.json" : fileName(draft.path),
        content: draft.content,
        baseline: draft.baseline,
        encoding: draft.encoding ?? "utf-8",
        bom: draft.bom ?? false,
        baselineEncoding: draft.baselineEncoding ?? draft.encoding,
        baselineBom: draft.baselineBom ?? draft.bom,
        baselineLoaded: true,
        loading: false,
        saving: false,
        error: null,
        decodeError: false,
        disconnected: remote,
        documentId: draft.id,
        version: 0,
        recovered: true,
        ...(draft.source.kind === "remote"
          ? { recoveryTarget: { hostId: draft.source.hostId, address: draft.source.address } }
          : {}),
      },
    },
  }));
}
