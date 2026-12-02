import { create } from "zustand";

import { presentError } from "@/lib/api/errors";
import { api } from "@/lib/api/ipc";
import { toast } from "@/store/toasts";
import i18n from "@/i18n/i18n";
import { isIpcError, type TextEncoding } from "@/lib/api/types";

import { readFileText } from "@/lib/files/resources/read";

export const EDITOR_DOCUMENT_MAX_BYTES = 128 * 1024;

export interface EditorEntry {
  recoveryTarget?: { hostId: string; address: string };
  recovered?: boolean;
  tabId: string;
  sessionId: string | null;
  path: string;
  name: string;
  content: string;
  baseline: string;
  /** Older in-memory checkpoints may omit these fields. */
  encoding?: TextEncoding;
  bom?: boolean;
  /** Strict format of the on-disk baseline used for optimistic save checks. */
  baselineEncoding?: TextEncoding;
  baselineBom?: boolean;
  /** False until a successful initial read; older checkpoints infer it from load state. */
  baselineLoaded?: boolean;
  /** An initial decode error may be retried with an explicit safe encoding. */
  decodeError?: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  saveFailure?: string;
  saveConflict?: boolean;
  disconnected?: boolean;
  documentId?: string;
  version?: number;
}

interface EditorsStore {
  entries: Record<string, EditorEntry>;
  open: (
    tabId: string,
    sessionId: string | null,
    path: string,
    target?: EditorEntry["recoveryTarget"],
  ) => Promise<void>;
  retryOpen: (tabId: string) => Promise<void>;
  change: (tabId: string, content: string, selection?: EditorSelectionSnapshot | null) => void;
  changeSaveEncoding: (tabId: string, encoding: TextEncoding) => boolean;
  reopen: (tabId: string, encoding: TextEncoding) => Promise<boolean>;
  save: (tabId: string) => Promise<boolean>;
  resolveConflict: (
    document: EditorDocument,
    disk: EditorDiskVersion,
    action: "reload" | "replace",
  ) => Promise<boolean>;
  discard: (tabId: string) => void;
  isDirty: (tabId: string) => boolean;
  markDisconnected: (sessionId: string) => void;
  reconnect: (
    tabId: string,
    sessionId: string,
    acceptChanges?: boolean,
    target?: EditorEntry["recoveryTarget"],
  ) => Promise<"ready" | "conflict" | "failed">;
}

export type {
  EditorDiskVersion,
  EditorDocument,
  EditorHistoryCheckpoint,
  EditorHistoryItem,
  EditorSelectionDirection,
  EditorSelectionSnapshot,
} from "./editors/history";
export {
  beginEditorComposition,
  beginEditorInput,
  consumeEditorSelectionRestore,
  editorDocument,
  editorHasPendingChanges,
  editorHistorySnapshot,
  endEditorComposition,
  fileName,
  peekEditorSelectionRestore,
  rememberEditorSelection,
  replaceEditorDocument,
  restoreEditorDraft,
  restoreEditorHistory,
  undoEditorEdit,
} from "./editors/history";
import {
  beginRead,
  cancelRead,
  clearEditorHistory,
  clearEditorTransients,
  cloneHistoryItem,
  cloneSelection,
  coalescibleInputType,
  diffSelection,
  finishRead,
  isDecodeError,
  normalizeSelection,
  pendingInputs,
  queueSelectionRestore,
  reads,
  recordEdit,
  saves,
  selections,
  versions,
  compositions,
} from "./editors/history";
import {
  editorHasPendingChanges,
  fileName,
  rememberEditorSelection,
  type EditorDiskVersion,
  type EditorDocument,
  type EditorSelectionSnapshot,
} from "./editors/history";

export const useEditors = create<EditorsStore>((set, get) => ({
  entries: {},

  open: async (tabId, sessionId, path, target) => {
    clearEditorHistory(tabId);
    saves.delete(tabId);
    const resource = beginRead(tabId, sessionId, path);
    const version = Symbol();
    versions.set(tabId, version);
    set((state) => ({
      entries: {
        ...state.entries,
        [tabId]: {
          tabId,
          sessionId,
          path,
          name: fileName(path),
          content: "",
          baseline: "",
          encoding: "utf-8",
          bom: false,
          baselineLoaded: false,
          loading: true,
          saving: false,
          error: null,
          decodeError: false,
          disconnected: false,
          documentId: crypto.randomUUID(),
          version: 0,
          recoveryTarget: target,
        },
      },
    }));

    try {
      const file = await readFileText(resource, "editor");
      if (versions.get(tabId) !== version) return;
      set((state) => {
        const current = state.entries[tabId];
        if (!current) {
          return state;
        }
        return {
          entries: {
            ...state.entries,
            [tabId]: {
              ...current,
              content: file.content,
              baseline: file.content,
              encoding: file.encoding,
              bom: file.bom,
              baselineEncoding: file.encoding,
              baselineBom: file.bom,
              baselineLoaded: true,
              loading: false,
              error: null,
              decodeError: false,
            },
          },
        };
      });
    } catch (error) {
      if (versions.get(tabId) !== version) return;
      set((state) => {
        const current = state.entries[tabId];
        if (!current) {
          return state;
        }
        return {
          entries: {
            ...state.entries,
            [tabId]: {
              ...current,
              loading: false,
              baselineLoaded: false,
              error: presentError(error),
              decodeError: isDecodeError(error),
            },
          },
        };
      });
    } finally {
      finishRead(tabId, resource);
    }
  },

  retryOpen: async (tabId) => {
    const entry = get().entries[tabId];
    if (
      !entry?.error ||
      entry.baselineLoaded !== false ||
      entry.disconnected ||
      entry.loading ||
      entry.saving ||
      editorHasPendingChanges(entry)
    )
      return;
    await get().open(tabId, entry.sessionId, entry.path, entry.recoveryTarget);
  },

  change: (tabId, content, selection) => {
    set((state) => {
      const current = state.entries[tabId];
      if (!current || current.loading || (!current.baselineLoaded && !!current.error)) {
        return state;
      }
      if (current.content === content) {
        if (selection !== undefined) rememberEditorSelection(tabId, selection);
        return state;
      }
      const pending = pendingInputs.get(tabId);
      pendingInputs.delete(tabId);
      const validPending =
        pending &&
        pending.content === current.content &&
        (!pending.documentId || !current.documentId || pending.documentId === current.documentId);
      const before = {
        content: current.content,
        selection: validPending
          ? cloneSelection(pending.selection)
          : cloneSelection(selections.get(tabId) ?? null),
      };
      const inputType = validPending ? pending.inputType : "insertText";
      const afterSelection =
        selection === undefined
          ? diffSelection(current.content, content)
          : (normalizeSelection(selection, content.length) ??
            diffSelection(current.content, content));
      const after = { content, selection: afterSelection };
      if (!compositions.has(tabId)) {
        recordEdit(current, before, after, inputType, coalescibleInputType(inputType));
      } else {
        const composition = compositions.get(tabId)!;
        composition.final = cloneHistoryItem(after);
      }
      return {
        entries: {
          ...state.entries,
          [tabId]: {
            ...current,
            content,
            documentId: current.documentId ?? crypto.randomUUID(),
            version: (current.version ?? 0) + 1,
          },
        },
      };
    });
    const updated = get().entries[tabId];
    if (updated && selection !== undefined) rememberEditorSelection(tabId, selection);
  },

  changeSaveEncoding: (tabId, encoding) => {
    const current = get().entries[tabId];
    if (
      !current ||
      current.loading ||
      current.saving ||
      current.disconnected ||
      current.error ||
      current.baselineLoaded === false
    )
      return false;
    const currentEncoding = current.encoding ?? "utf-8";
    if (currentEncoding === encoding) return true;
    const baselineEncoding = current.baselineEncoding ?? currentEncoding;
    const baselineBom = current.baselineBom ?? current.bom ?? false;
    const bom =
      encoding === baselineEncoding
        ? baselineBom
        : encoding === "utf-16le" || encoding === "utf-16be";
    set((state) => {
      const entry = state.entries[tabId];
      if (!entry) return state;
      return {
        entries: {
          ...state.entries,
          [tabId]: { ...entry, encoding, bom, baselineEncoding, baselineBom },
        },
      };
    });
    return true;
  },

  reopen: async (tabId, encoding) => {
    const current = get().entries[tabId];
    if (
      !current ||
      current.loading ||
      current.saving ||
      current.disconnected ||
      (!!current.error && !current.decodeError) ||
      (current.baselineLoaded === false && !current.decodeError) ||
      editorHasPendingChanges(current)
    )
      return false;
    const version = Symbol();
    versions.set(tabId, version);
    const resource = beginRead(tabId, current.sessionId, current.path);
    set((state) => {
      const entry = state.entries[tabId];
      if (!entry) return state;
      return {
        entries: {
          ...state.entries,
          [tabId]: { ...entry, loading: true, error: null, decodeError: false },
        },
      };
    });
    try {
      const file = await readFileText(resource, "editor", encoding);
      if (versions.get(tabId) !== version || reads.get(tabId) !== resource) return false;
      set((state) => {
        const entry = state.entries[tabId];
        if (!entry) return state;
        return {
          entries: {
            ...state.entries,
            [tabId]: {
              ...entry,
              content: file.content,
              baseline: file.content,
              encoding: file.encoding,
              bom: file.bom,
              baselineEncoding: file.encoding,
              baselineBom: file.bom,
              loading: false,
              baselineLoaded: true,
              decodeError: false,
              documentId: crypto.randomUUID(),
              version: 0,
            },
          },
        };
      });
      clearEditorHistory(tabId);
      return true;
    } catch (error) {
      if (versions.get(tabId) === version && !resource.scope.signal.aborted) {
        const message = presentError(error);
        toast(message, "error");
        set((state) => {
          const entry = state.entries[tabId];
          if (!entry || entry.baselineLoaded !== false) return state;
          return {
            entries: {
              ...state.entries,
              [tabId]: {
                ...entry,
                loading: false,
                error: message,
                decodeError: isDecodeError(error),
              },
            },
          };
        });
      }
      return false;
    } finally {
      if (versions.get(tabId) === version) {
        set((state) => {
          const entry = state.entries[tabId];
          if (!entry) return state;
          return {
            entries: {
              ...state.entries,
              [tabId]: {
                ...entry,
                loading: false,
              },
            },
          };
        });
      }
      finishRead(tabId, resource);
    }
  },

  save: (tabId) => {
    const current = get().entries[tabId];
    if (
      !current ||
      current.loading ||
      current.error ||
      current.disconnected ||
      current.baselineLoaded === false
    ) {
      return Promise.resolve(false);
    }
    const version = versions.get(tabId) ?? Symbol();
    versions.set(tabId, version);
    const pending = saves.get(tabId);
    if (pending?.version === version) return pending.operation;
    if (!editorHasPendingChanges(current)) {
      return Promise.resolve(true);
    }

    set((state) => ({
      entries: { ...state.entries, [tabId]: { ...current, saving: true } },
    }));

    const submitted = current.content;
    const operation = (async () => {
      try {
        if (current.sessionId === null) {
          await api.localWriteText(
            current.path,
            submitted,
            current.baseline,
            current.encoding ?? "utf-8",
            current.bom ?? false,
            current.baselineEncoding,
            current.baselineBom,
          );
        } else {
          await api.sftpWriteText(
            current.sessionId,
            current.path,
            submitted,
            current.baseline,
            current.encoding ?? "utf-8",
            current.bom ?? false,
            current.baselineEncoding,
            current.baselineBom,
          );
        }
        if (versions.get(tabId) !== version || !get().entries[tabId]) return false;
        set((state) => {
          const entry = state.entries[tabId];
          if (!entry) {
            return state;
          }
          return {
            entries: {
              ...state.entries,
              [tabId]: {
                ...entry,
                baseline: submitted,
                baselineEncoding: current.encoding ?? "utf-8",
                baselineBom: current.bom ?? false,
                saving: false,
                saveFailure: undefined,
                saveConflict: false,
              },
            },
          };
        });
        toast(i18n.t("editor.saved"), "success");
        return true;
      } catch (error) {
        if (versions.get(tabId) !== version) return false;
        set((state) => {
          const entry = state.entries[tabId];
          if (!entry) {
            return state;
          }
          return {
            entries: {
              ...state.entries,
              [tabId]: {
                ...entry,
                saving: false,
                saveFailure: presentError(error),
                saveConflict:
                  isIpcError(error) &&
                  [
                    "editor.localFileChanged",
                    "editor.remoteFileChanged",
                    "editor.textFormatChanged",
                  ].includes(error.message),
              },
            },
          };
        });
        const cancelled =
          isIpcError(error) &&
          error.code === "validation" &&
          error.message === "editor.saveCancelled";
        toast(presentError(error), cancelled ? "info" : "error");
        return false;
      }
    })().finally(() => {
      if (saves.get(tabId)?.operation === operation) saves.delete(tabId);
    });
    saves.set(tabId, { version, operation });
    return operation;
  },

  resolveConflict: async (document, disk, action) => {
    const entry = get().entries[document.tabId];
    if (
      !entry ||
      entry.saving ||
      entry.disconnected ||
      entry.documentId !== document.documentId ||
      entry.version !== document.version
    ) {
      toast(i18n.t("editor.reviewStale"), "error");
      return false;
    }
    if (action === "reload") {
      const before = {
        content: entry.content,
        selection: cloneSelection(selections.get(document.tabId) ?? null),
      };
      const afterSelection = diffSelection(entry.content, disk.content);
      clearEditorTransients(document.tabId);
      recordEdit(
        entry,
        before,
        { content: disk.content, selection: afterSelection },
        "reload",
        false,
      );
      const reloaded = {
        ...entry,
        baseline: disk.content,
        content: disk.content,
        encoding: disk.encoding,
        bom: disk.bom,
        baselineEncoding: disk.encoding,
        baselineBom: disk.bom,
        version: (entry.version ?? 0) + 1,
        saveFailure: undefined,
        saveConflict: false,
      };
      rememberEditorSelection(document.tabId, afterSelection);
      queueSelectionRestore(document.tabId, reloaded, disk.content, afterSelection);
      set((state) => ({ entries: { ...state.entries, [document.tabId]: reloaded } }));
    } else {
      set((state) => ({
        entries: {
          ...state.entries,
          [document.tabId]: {
            ...entry,
            baseline: disk.content,
            encoding: entry.encoding,
            bom: entry.bom,
            // The reviewed disk format is the strict source for the next save.
            baselineEncoding: disk.encoding,
            baselineBom: disk.bom,
            saveFailure: undefined,
            saveConflict: false,
          },
        },
      }));
    }
    return action === "replace" ? get().save(document.tabId) : true;
  },

  discard: (tabId) => {
    cancelRead(tabId);
    clearEditorHistory(tabId);
    versions.delete(tabId);
    saves.delete(tabId);
    set((state) => {
      const next = { ...state.entries };
      delete next[tabId];
      return { entries: next };
    });
  },

  isDirty: (tabId) => {
    const entry = get().entries[tabId];
    return !!entry && !entry.loading && editorHasPendingChanges(entry);
  },

  markDisconnected: (sessionId) =>
    set((state) => {
      const entries = { ...state.entries };
      for (const [id, entry] of Object.entries(entries)) {
        if (entry.sessionId !== sessionId) continue;
        cancelRead(id);
        versions.set(id, Symbol());
        saves.delete(id);
        entries[id] = {
          ...entry,
          baselineLoaded: entry.baselineLoaded ?? (!entry.loading && !entry.error),
          disconnected: true,
          saving: false,
          loading: false,
        };
      }
      return { entries };
    }),

  reconnect: async (tabId, sessionId, acceptChanges = false, target) => {
    const current = get().entries[tabId];
    if (!current || !current.disconnected) return "failed";
    if (
      current.recoveryTarget &&
      (current.recoveryTarget.hostId !== target?.hostId ||
        current.recoveryTarget.address !== target?.address)
    ) {
      toast(i18n.t("editor.recoveryDestinationChanged"), "error");
      return "failed";
    }
    const version = versions.get(tabId);
    const resource = beginRead(tabId, sessionId, current.path);
    try {
      // Only a successful/restored baseline carries an explicit decoding
      // choice. A failed initial open still has placeholder UTF-8 metadata and
      // must auto-detect on its first successful reconnect.
      const reviewedEncoding = current.baselineLoaded
        ? (current.baselineEncoding ?? current.encoding)
        : undefined;
      const file = await readFileText(resource, "editor", reviewedEncoding);
      const entry = get().entries[tabId];
      if (
        !entry ||
        versions.get(tabId) !== version ||
        !entry.disconnected ||
        reads.get(tabId) !== resource
      )
        return "failed";
      const baselineLoaded = entry.baselineLoaded ?? (!entry.loading && !entry.error);
      const baselineEncoding = entry.baselineEncoding ?? entry.encoding ?? "utf-8";
      const baselineBom = entry.baselineBom ?? entry.bom ?? false;
      const keepDraft = editorHasPendingChanges(entry);
      const changed =
        file.content !== entry.baseline ||
        file.encoding !== baselineEncoding ||
        file.bom !== baselineBom;
      if (keepDraft && baselineLoaded && changed && !acceptChanges) return "conflict";
      if (!keepDraft && changed) clearEditorHistory(tabId);
      versions.set(tabId, Symbol());
      set((state) => ({
        entries: {
          ...state.entries,
          [tabId]: {
            ...entry,
            sessionId,
            documentId: crypto.randomUUID(),
            version: 0,
            content: keepDraft ? entry.content : file.content,
            baseline: file.content,
            encoding:
              keepDraft && baselineLoaded ? (entry.encoding ?? file.encoding) : file.encoding,
            bom: keepDraft && baselineLoaded ? (entry.bom ?? file.bom) : file.bom,
            // Keep the explicitly selected draft format as the save target;
            // the re-read format is the baseline that must still match.
            baselineEncoding: file.encoding,
            baselineBom: file.bom,
            baselineLoaded: true,
            loading: false,
            saveFailure: undefined,
            saveConflict: false,
            disconnected: false,
            error: null,
            decodeError: false,
          },
        },
      }));
      return "ready";
    } catch (error) {
      if (
        reads.get(tabId) === resource &&
        versions.get(tabId) === version &&
        !resource.scope.signal.aborted
      )
        toast(presentError(error), "error");
      return "failed";
    } finally {
      finishRead(tabId, resource);
    }
  },
}));
