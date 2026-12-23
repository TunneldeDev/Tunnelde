import { updateHistoryKey, matchingUpdateState } from "@/lib/updates/stateIdentity";
import { create } from "zustand";

import { presentError } from "@/lib/api/errors";
import { api, isTauri } from "@/lib/api/ipc";
import type { ReleaseHistory, RollbackApproval, UpdateState } from "@/lib/api/types";
import { toast } from "@/store/ui/toasts";
import { useSettings } from "@/store/preferences/settings";
import i18n from "@/i18n/i18n";
import { isIpcError } from "@/lib/api/types";
import { useWorkspace } from "@/store/workspace";
import { checkpointEditorDrafts } from "@/lib/editor/recovery/checkpoint";

interface UpdatesStore {
  state: UpdateState | null;
  busy: boolean;
  history: {
    key: string;
    loading: boolean;
    data: ReleaseHistory | null;
    error: string | null;
  } | null;
  loadHistory: (retry?: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  check: (force?: boolean) => Promise<void>;
  install: (rollback?: RollbackApproval) => Promise<void>;
  skip: () => Promise<void>;
  apply: (state: UpdateState) => void;
}

let refreshVersion = 0;
let historyRequest = 0;

export { updateHistoryKey, matchingUpdateState } from "@/lib/updates/stateIdentity";

export const useUpdates = create<UpdatesStore>((set, get) => ({
  state: null,
  busy: false,
  history: null,

  loadHistory: async (retry = false) => {
    const snapshot = matchingUpdateState(get().state, useSettings.getState().settings);
    if (!isTauri() || !snapshot?.available || snapshot.rollback || !snapshot.version) return;
    const key = updateHistoryKey(snapshot);
    const previous = get().history;
    if (previous?.key === key && (previous.loading || !retry)) return;
    const request = ++historyRequest;
    set({
      history: {
        key,
        loading: true,
        data: previous?.key === key ? previous.data : null,
        error: null,
      },
    });
    try {
      const data = await api.updateHistory(snapshot.version);
      const current = matchingUpdateState(get().state, useSettings.getState().settings);
      if (request !== historyRequest) return;
      if (!current || updateHistoryKey(current) !== key) {
        set({ history: null });
        return;
      }
      set({ history: { key, loading: false, data, error: null } });
    } catch (error) {
      const current = matchingUpdateState(get().state, useSettings.getState().settings);
      if (request !== historyRequest) return;
      if (!current || updateHistoryKey(current) !== key) {
        set({ history: null });
        return;
      }
      set({
        history: {
          key,
          loading: false,
          data: previous?.key === key ? previous.data : null,
          error: presentError(error),
        },
      });
    }
  },

  refresh: async () => {
    if (!isTauri()) {
      return;
    }
    const request = ++refreshVersion;
    const previous = get().state;
    try {
      const state = await api.updateState();
      if (request === refreshVersion && get().state === previous) set({ state });
    } catch {
      // A missing update state is not worth interrupting startup.
    }
  },

  check: async (force = true) => {
    if (!isTauri() || get().busy) {
      return;
    }
    set({ busy: true });
    try {
      const state = await api.checkUpdates(force);
      set({ state, busy: false });
    } catch (error) {
      set({ busy: false });
      const hasDiagnostics = isIpcError(error) && Array.isArray(error.details?.sourceErrors);
      toast(
        hasDiagnostics && error.message === "updates.sourcesUnavailable"
          ? i18n.t("updates.sourcesUnavailableNotification")
          : presentError(error),
        "error",
        hasDiagnostics
          ? {
              label: i18n.t("updates.viewDiagnostics"),
              onClick: () => useWorkspace.getState().openPage("updates"),
            }
          : undefined,
      );
    }
  },

  install: async (rollback) => {
    if (!isTauri() || get().busy) {
      return;
    }
    set({ busy: true });
    try {
      if (!(await checkpointEditorDrafts())) return;
      await api.installUpdate(rollback);
    } catch (error) {
      set({ busy: false });
      toast(presentError(error), "error");
    } finally {
      set({ busy: false });
    }
  },

  skip: async () => {
    const version = matchingUpdateState(get().state, useSettings.getState().settings)?.version;
    if (!version) {
      return;
    }
    if (!(await useSettings.getState().update({ skippedVersion: version }))) return;
    const state = matchingUpdateState(get().state, useSettings.getState().settings);
    if (state?.version === version) {
      set({ state: { ...state, skipped: true } });
    }
  },

  apply: (state) => set({ state }),
}));
