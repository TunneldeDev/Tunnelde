import { saveSettingsDocument, settingsJsonText, rebaseSettingsDraft } from "./settingsDocument";
import i18n from "@/i18n/i18n";
import { presentError } from "@/lib/api/errors";
import { api } from "@/lib/api/ipc";
import { isIpcError } from "@/lib/api/types";
import { toast } from "@/store/ui/toasts";

import type { StoreApi } from "zustand";
import type { EditorsStore } from ".";
import {
  clearEditorTransients,
  cloneSelection,
  diffSelection,
  editorHasPendingChanges,
  queueSelectionRestore,
  recordEdit,
  rememberEditorSelection,
  saves,
  selections,
  versions,
} from "../editors/history";
export function saveActions(
  set: StoreApi<EditorsStore>["setState"],
  get: StoreApi<EditorsStore>["getState"],
): Pick<EditorsStore, "save" | "resolveConflict"> {
  return {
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
          let baseline = submitted;
          if (current.origin?.kind === "settings") {
            baseline = await saveSettingsDocument(current);
          } else if (current.sessionId === null) {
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
          if (get().entries[tabId]?.content === submitted && baseline !== submitted)
            get().change(tabId, baseline);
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
                  baseline,
                  content: entry.content === submitted ? baseline : entry.content,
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
                    (error instanceof Error && error.message === "settings.jsonChanged") ||
                    (isIpcError(error) &&
                      [
                        "settings.jsonChanged",
                        "editor.localFileChanged",
                        "editor.remoteFileChanged",
                        "editor.textFormatChanged",
                      ].includes(error.message)),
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
      if (entry.origin?.kind === "settings" && disk.content !== settingsJsonText()) {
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
        if (entry.origin?.kind === "settings")
          get().change(document.tabId, rebaseSettingsDraft(entry, disk.content));
        const current = get().entries[document.tabId]!;
        set((state) => ({
          entries: {
            ...state.entries,
            [document.tabId]: {
              ...current,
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
  };
}
