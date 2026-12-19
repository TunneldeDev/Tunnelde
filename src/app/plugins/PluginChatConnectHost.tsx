import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConnectDialog } from "@/features/connect/ConnectDialog";
import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { SshSession } from "@/lib/api/types";
import { reportError } from "@/lib/diagnostics";
import { useHosts } from "@/store/hosts/hosts";

interface ChatConnectRequest {
  requestId: string;
  hostId: string;
}

/** Main-document owner for native chat connection prompts. Credentials and the
 * reviewed connection stay in main; the satellite receives only the resulting
 * session summary after the original native origin is reauthorized. */
export function PluginChatConnectHost() {
  const hosts = useHosts((state) => state.hosts);
  const [request, setRequest] = useState<ChatConnectRequest | null>(null);
  const active = useRef<string | null>(null);
  const reply = useCallback(
    async (pending: ChatConnectRequest, session: SshSession | null, error?: string) => {
      active.current = null;
      setRequest(null);
      try {
        await invoke("plugin_chat_connect_reply", {
          requestId: pending.requestId,
          session,
          error: error ?? null,
        });
      } catch (cause) {
        reportError("plugins.chat", "connectDialogReply", cause);
      }
    },
    [],
  );
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<ChatConnectRequest>("plugin://chat-connect", ({ payload }) => {
      if (disposed) return;
      if (active.current) {
        void invoke("plugin_chat_connect_reply", {
          requestId: payload.requestId,
          session: null,
          error: "plugin.chat.busy",
        }).catch((error) => reportError("plugins.chat", "connectDialogBusy", error));
        return;
      }
      if (!useHosts.getState().hosts.some((host) => host.id === payload.hostId)) {
        void reply(payload, null, "plugin.chat.hostUnavailable");
        return;
      }
      active.current = payload.requestId;
      setRequest(payload);
    }).then(
      (stop) => {
        if (disposed) stop();
        else unlisten = stop;
      },
      (error) => {
        if (!disposed) reportError("plugins.chat", "connectDialogListen", error);
      },
    );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [reply]);
  const host = request ? hosts.find((item) => item.id === request.hostId) : undefined;
  if (!request || !host) return null;
  return (
    <ConnectDialog
      host={host}
      after="background"
      onClose={() => void reply(request, null)}
      onConnected={(session) => void reply(request, session)}
    />
  );
}
