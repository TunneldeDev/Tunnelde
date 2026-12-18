import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  PluginChatConfigDialog,
  type ChatConfigDraft,
} from "@/features/plugins/chat/components/PluginChatConfig";
import { PluginExecutionDialog } from "@/features/plugins/commands/components/PluginExecutionDialog";
import { api } from "@/lib/api/ipc";
import { presentError } from "@/lib/api/errors";
import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { PluginChatDialog, PluginChatDialogEvent } from "@/lib/plugins/services/chatDialog";
import { normalizeChatConfig } from "@/lib/plugins/services/pluginChat";
import { reportError } from "@/lib/diagnostics";
import { usePlugins } from "@/store/plugins";
import { useSsh } from "@/store/session/ssh";

interface ActiveDialog {
  requestId: string;
  dialog: PluginChatDialog;
}

/** Main-document owner for chat configuration and execution editors. The
 * satellite sends only a display snapshot; credentials entered here are merged
 * into the exact native command by Rust and never returned to the satellite. */
export function PluginChatDialogHost() {
  const sessions = useSsh((state) => state.sessions);
  const [active, setActive] = useState<ActiveDialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<ActiveDialog | null>(null);
  const submitting = useRef(false);

  const reply = useCallback(async (requestId: string, input: Record<string, unknown> | null) => {
    await invoke("plugin_chat_dialog_reply", {
      requestId,
      input,
      error: null,
    });
  }, []);

  const submit = useCallback(
    async (input: Record<string, unknown> | null): Promise<boolean> => {
      const pending = current.current;
      if (!pending || submitting.current) return false;
      submitting.current = true;
      setBusy(true);
      setError(null);
      try {
        await reply(pending.requestId, input);
        current.current = null;
        setActive(null);
        return true;
      } catch (cause) {
        setError(presentError(cause));
        return false;
      } finally {
        submitting.current = false;
        setBusy(false);
      }
    },
    [reply],
  );

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<PluginChatDialogEvent>("plugin://chat-dialog", ({ payload }) => {
      if (disposed) return;
      const dialog = payload.dialog;
      if (current.current) {
        void invoke("plugin_chat_dialog_reply", {
          requestId: payload.requestId,
          input: null,
          error: "plugin.chat.busy",
        }).catch((cause) => reportError("plugins.chat", "dialogBusy", cause));
        return;
      }
      const plugin = usePlugins
        .getState()
        .items.find((item) => item.id === dialog.pluginId && item.status === "running");
      if (!plugin) {
        void invoke("plugin_chat_dialog_reply", {
          requestId: payload.requestId,
          input: null,
          error: "plugin.notRunning",
        }).catch((cause) => reportError("plugins.chat", "dialogUnavailable", cause));
        return;
      }
      const next = { requestId: payload.requestId, dialog };
      current.current = next;
      setActive(next);
      setError(null);
    }).then(
      (stop) => {
        if (disposed) stop();
        else unlisten = stop;
      },
      (cause) => {
        if (!disposed) reportError("plugins.chat", "dialogListen", cause);
      },
    );
    return () => {
      disposed = true;
      unlisten?.();
      const pending = current.current;
      current.current = null;
      if (pending) {
        void reply(pending.requestId, null).catch((cause) =>
          reportError("plugins.chat", "dialogCleanup", cause),
        );
      }
    };
  }, [reply]);

  if (!active) return null;
  const { dialog } = active;
  if (dialog.kind === "config") {
    return (
      <PluginChatConfigDialog
        config={normalizeChatConfig(dialog.config)}
        title={dialog.title}
        profilePolicy={dialog.profilePolicy}
        managedTargets={dialog.managedTargets}
        busy={busy}
        error={error}
        sessions={sessions}
        pickExecutable={(title) => api.pluginPickExecutable(title)}
        pickFolder={(title) => api.pluginPickFolder(title)}
        onClose={() => void submit(null)}
        onSave={(draft: ChatConfigDraft) => submit({ config: draft })}
      />
    );
  }
  return (
    <PluginExecutionDialog
      targetId={dialog.targetId}
      targetName={dialog.targetName}
      execution={dialog.execution}
      apiAssistant={dialog.apiAssistant}
      busy={busy}
      error={error}
      pickFolder={(title) => api.pluginPickFolder(title)}
      onClose={() => void submit(null)}
      onSave={(input) => submit(input).then(() => undefined)}
    />
  );
}
