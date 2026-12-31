import { disconnectConnectionBatch } from "@/lib/session/connections/connectionBatch";
import { reconnectEndedSession, reconnectHost } from "@/features/hosts/panel/reconnect";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { windowViews } from "../native/windowViews";
import { toast } from "@/store/ui/toasts";
import { presentError } from "@/lib/api/errors";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useSsh } from "@/store/session/ssh";
import { useHosts } from "@/store/hosts/hosts";
import type { Host, SshSession } from "@/lib/api/types";
import type { SessionHistory } from "@/store/session/sshHistory";

export type ConnectionHistory = SessionHistory & { reconnect?: "ready" | "connecting" };

function projectHistory(
  history: SessionHistory[],
  sessions: SshSession[],
  hosts: Host[],
  connecting: string[],
): ConnectionHistory[] {
  return history.map((entry) => {
    const host = reconnectHost(entry, sessions, hosts);
    return host
      ? { ...entry, reconnect: connecting.includes(host.id) ? "connecting" : "ready" }
      : entry;
  });
}

export interface ConnectionPanelModel {
  version: 1;
  sessions: SshSession[];
  history: ConnectionHistory[];
  hosts: { id: string; name: string }[];
  disconnectingSessionIds: string[];
}
type DisconnectMany = (ids: readonly string[]) => Promise<{ closed: string[]; failed: string[] }>;
const Context = createContext<
  | (ConnectionPanelModel & {
      disconnect: (id: string) => Promise<void>;
      reconnect: (id: string) => Promise<void>;
      disconnectMany: DisconnectMany;
    })
  | null
>(null);
export function ConnectionModelScope({
  model,
  disconnect,
  reconnect,
  disconnectMany,
  children,
}: {
  model: ConnectionPanelModel;
  disconnect: (id: string) => Promise<void>;
  reconnect: (id: string) => Promise<void>;
  disconnectMany: DisconnectMany;
  children: ReactNode;
}) {
  return (
    <Context.Provider value={{ ...model, disconnect, reconnect, disconnectMany }}>
      {children}
    </Context.Provider>
  );
}
export function connectionPanelModel(): ConnectionPanelModel {
  const { sessions, history, connectingHostIds, disconnectingSessionIds } = useSsh.getState();
  const { hosts } = useHosts.getState();
  return {
    version: 1,
    sessions,
    history: projectHistory(history, sessions, hosts, connectingHostIds),
    disconnectingSessionIds,
    // Never serialize full hosts: they contain credential references/settings.
    hosts: hosts.map(({ id, name }) => ({ id, name })),
  };
}
export function useConnectionPanelModel() {
  const remote = useContext(Context);
  const sessions = useSsh((s) => s.sessions);
  const history = useSsh((s) => s.history);
  const connecting = useSsh((s) => s.connectingHostIds);
  const disconnectingSessionIds = useSsh((s) => s.disconnectingSessionIds);
  const disconnect = useSsh((s) => s.disconnect);
  const hosts = useHosts((s) => s.hosts);
  const projected = useMemo(
    () => projectHistory(history, sessions, hosts, connecting),
    [history, sessions, hosts, connecting],
  );
  const actOnSession = async (kind: "disconnect" | "reconnect", id: string) => {
    const state = usePanelWindows.getState();
    try {
      if (!state.available) {
        await (kind === "disconnect" ? disconnect(id) : reconnectEndedSession(id));
        return;
      }
      const client = windowViews()?.client;
      const lease = state.snapshot.panels.find(
        (panel) => panel.panelId === "connections" && panel.windowId === state.windowId,
      );
      if (!client || !lease) throw new Error("panel.window.staleOwner");
      await client.action(lease, { kind, sessionId: id });
    } catch (error) {
      toast(presentError(error), "error");
    }
  };
  return (
    remote ?? {
      sessions,
      history: projected,
      hosts,
      disconnectingSessionIds,
      disconnectMany: async (ids: readonly string[]) => {
        if (!usePanelWindows.getState().available) return useSsh.getState().disconnectMany(ids);
        const client = windowViews()?.client;
        const state = usePanelWindows.getState();
        // Bind the WHOLE confirmed batch to one lease; a late model refresh or
        // owner change must not let queued workers retarget another generation.
        const lease = state.snapshot.panels.find(
          (panel) => panel.panelId === "connections" && panel.windowId === state.windowId,
        );
        return disconnectConnectionBatch(ids, async (id) => {
          try {
            if (!client || !lease) throw new Error("panel.window.staleOwner");
            await client.action(lease, { kind: "disconnect", sessionId: id });
          } catch (error) {
            toast(presentError(error), "error");
            throw error;
          }
        });
      },
      disconnect: (id: string) => actOnSession("disconnect", id),
      reconnect: (id: string) => actOnSession("reconnect", id),
    }
  );
}
