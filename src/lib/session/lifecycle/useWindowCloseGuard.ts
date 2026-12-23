import { unsavedHosts } from "@/store/workspace/hostEditor";
import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";

import i18n from "@/i18n/i18n";
import { presentError } from "@/lib/api/errors";
import { isTauri } from "@/lib/api/ipc";
import { useDialogs } from "@/store/ui/dialogs";
import { useEditors } from "@/store/editors";
import { useSettings } from "@/store/preferences/settings";
import { toast } from "@/store/ui/toasts";
import { beforeWindowReload } from "./reload";
import { checkpointEditorDrafts } from "@/lib/editor/recovery/checkpoint";

/** Native ownership is replaced when a document navigates. Ordinary event
 * listeners cannot retain a Tauri close veto after their JavaScript is gone. */
export function useWindowCloseGuard(): void {
  useEffect(() => {
    if (!isTauri()) return;
    const owner = crypto.randomUUID();
    let alive = true;
    let closing = false;
    let unlisten: (() => Promise<void>) | undefined;

    const keepsWindow = () => {
      const state = useSettings.getState();
      return state.info?.os === "macos" || state.settings.closeToTray;
    };

    const closeWindow = async () => {
      if (!alive || closing) return;
      closing = true;
      try {
        if (!(await checkpointEditorDrafts(() => alive))) return;
        await invoke("main_window_close_guard_finish", { owner });
      } catch (error) {
        // A failed close retains both the guard and the user's in-memory draft.
        if (alive) toast(presentError(error), "error");
      } finally {
        closing = false;
      }
    };

    function onCloseRequested() {
      if (!alive || closing || keepsWindow()) return;
      const editors = useEditors.getState();
      const hosts = unsavedHosts();
      const dirty = Object.values(editors.entries).filter((entry) => editors.isDirty(entry.tabId));
      if (!dirty.length && !hosts) {
        void closeWindow();
        return;
      }
      const dialog = useDialogs.getState().dialog;
      if (!hosts && useSettings.getState().settings.editorDraftRecovery) {
        void closeWindow();
        return;
      }
      if (dialog.kind === "confirm" && dialog.onConfirm === closeWindow) return;
      useDialogs.getState().confirm({
        title: i18n.t("window.unsavedTitle"),
        body: [
          dirty.length
            ? i18n.t("window.unsavedBody", { names: dirty.map((entry) => entry.name).join(", ") })
            : "",
          hosts,
        ]
          .filter(Boolean)
          .join("\n"),
        confirmLabel: i18n.t("window.discardAndClose"),
        danger: true,
        onConfirm: closeWindow,
      });
    }

    const subscription = (async () => {
      const stop = await listen<string>("ui://close-requested", ({ payload }) => {
        if (payload === owner) onCloseRequested();
      });
      const release = async () => {
        await invoke("main_window_close_guard_release", { owner });
        await stop();
      };
      try {
        await invoke("main_window_close_guard_claim", { owner });
      } catch (error) {
        await stop();
        throw error;
      }
      if (alive) unlisten = release;
      else await release();
    })();
    const removeReloadPreparation = beforeWindowReload(async () => {
      await subscription;
      await unlisten?.();
      unlisten = undefined;
    });
    void subscription.catch((error) => {
      if (alive) toast(presentError(error), "error");
    });
    return () => {
      alive = false;
      removeReloadPreparation();
      void unlisten?.().catch(() => undefined);
    };
  }, []);
}
