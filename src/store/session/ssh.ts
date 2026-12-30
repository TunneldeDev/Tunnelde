import { create } from "zustand";

import { presentError } from "@/lib/api/errors";
import { api } from "@/lib/api/ipc";
import type { SshConnectRequest, SshSession } from "@/lib/api/types";
import { toast } from "@/store/ui/toasts";
import { useWorkspace } from "@/store/workspace";
import { useMonitor } from "@/store/monitor/monitor";
import { trackStatusActivity } from "@/store/workspace/statusActivity";

import { recordSessionEvent, type SessionHistory } from "./sshHistory";

const connections = new Map<string, Promise<SshSession | null>>();
interface Disconnection {
  promise: Promise<void>;
  reportToast: boolean;
  failed: boolean;
  error?: unknown;
}
const disconnections = new Map<string, Disconnection>();
// Each caller observes the shared operation's failure in its own window. A
// coalesced request must not mistake another caller's failed disconnect for success.
function observeDisconnection(entry: Disconnection, onError?: (error: unknown) => void) {
  if (!onError) {
    entry.reportToast = true;
    return entry.promise;
  }
  return entry.promise.then(() => {
    if (entry.failed) onError(entry.error);
  });
}
let sessionVersion = 0;
let snapshotVersion = 0;

export interface SshAcquisition {
  key: string;
  connect: (request: SshConnectRequest) => Promise<SshSession>;
}

interface SshStore {
  sessions: SshSession[];
  history: SessionHistory[];
  connectingHostId: string | null;
  connectingHostIds: string[];
  disconnectingSessionIds: string[];
  refresh: () => Promise<void>;
  /** Record a native-accepted published connection before mounting its consumers. */
  acceptSession: (session: SshSession) => void;
  connect: (
    request: SshConnectRequest,
    onError?: (error: unknown) => void,
    acquisition?: SshAcquisition,
  ) => Promise<SshSession | null>;
  disconnect: (sessionId: string, onError?: (error: unknown) => void) => Promise<void>;
  disconnectMany: (
    sessionIds: readonly string[],
  ) => Promise<{ closed: string[]; failed: string[] }>;
  forget: (sessionId: string, reason?: string) => void;
  renameHost: (hostId: string, title: string) => void;
}

export const useSsh = create<SshStore>((set, get) => ({
  sessions: [],
  history: [],
  connectingHostId: null,
  connectingHostIds: [],
  disconnectingSessionIds: [],

  acceptSession: (session) => {
    sessionVersion += 1;
    set((state) => ({
      sessions: [...state.sessions.filter((item) => item.id !== session.id), session],
      history: recordSessionEvent(state.history, session, "connected"),
    }));
  },

  renameHost: (hostId, title) => {
    sessionVersion += 1;
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.hostId === hostId ? { ...session, title } : session,
      ),
    }));
    useWorkspace.getState().renameHost(hostId, title);
  },

  refresh: async () => {
    const version = sessionVersion;
    const request = ++snapshotVersion;
    try {
      const sessions = await api.sshSessions();
      if (sessionVersion === version && snapshotVersion === request) {
        const alive = new Set(sessions.map((session) => session.id));
        const ended = get().sessions.filter((session) => !alive.has(session.id));
        let history = get().history;
        for (const session of sessions) history = recordSessionEvent(history, session, "connected");
        for (const session of ended) history = recordSessionEvent(history, session, "ended");
        set({ sessions, history });
        for (const session of ended) {
          useMonitor.getState().forget(session.id);
          useWorkspace.getState().closeSession(session.id);
        }
      }
    } catch {
      // A missing session list never blocks the workspace.
    }
  },

  connect: (request, onError, acquisition) => {
    const connectionKey = `${request.hostId}:${request.purpose ?? (request.background ? "background" : "terminal")}:${acquisition?.key ?? "native"}`;
    const existing = connections.get(connectionKey);
    if (existing) {
      return existing;
    }
    set((state) => ({
      connectingHostId: request.hostId,
      connectingHostIds: [...new Set([...state.connectingHostIds, request.hostId])],
    }));
    const operation = (async () => {
      try {
        const session = await trackStatusActivity("connection", () =>
          (acquisition?.connect ?? api.sshConnect)(request),
        );
        get().acceptSession(session);
        if (!request.hostId.startsWith("source:"))
          void api.markHostUsed(request.hostId).catch(() => undefined);
        return session;
      } catch (error) {
        if (onError) onError(error);
        else toast(presentError(error), "error");
        return null;
      } finally {
        connections.delete(connectionKey);
        set((state) => {
          const connectingHostIds = [...connections.keys()].some((key) =>
            key.startsWith(`${request.hostId}:`),
          )
            ? state.connectingHostIds
            : state.connectingHostIds.filter((id) => id !== request.hostId);
          return { connectingHostIds, connectingHostId: connectingHostIds.at(-1) ?? null };
        });
      }
    })();
    connections.set(connectionKey, operation);
    return operation;
  },

  disconnect: (sessionId, onError) => {
    const existing = disconnections.get(sessionId);
    if (existing) return observeDisconnection(existing, onError);
    const session = get().sessions.find((item) => item.id === sessionId);
    if (!session) return Promise.resolve();
    set((state) => ({
      disconnectingSessionIds: [...state.disconnectingSessionIds, sessionId],
      history: recordSessionEvent(state.history, session, "disconnecting"),
    }));
    const entry: Disconnection = {
      promise: Promise.resolve(),
      reportToast: !onError,
      failed: false,
    };
    const operation = (async () => {
      try {
        await api.sshDisconnect(sessionId);
        get().forget(sessionId);
        useWorkspace.getState().closeSession(sessionId);
      } catch (error) {
        if (get().sessions.some((item) => item.id === sessionId)) {
          set((state) => ({
            history: recordSessionEvent(
              state.history,
              session,
              "disconnectFailed",
              presentError(error),
            ),
          }));
        }
        entry.failed = true;
        entry.error = error;
        if (entry.reportToast) toast(presentError(error), "error");
      } finally {
        disconnections.delete(sessionId);
        set((state) => ({
          disconnectingSessionIds: state.disconnectingSessionIds.filter((id) => id !== sessionId),
        }));
      }
    })();
    entry.promise = operation;
    disconnections.set(sessionId, entry);
    return observeDisconnection(entry, onError);
  },

  disconnectMany: async (sessionIds) => {
    const ids = [...new Set(sessionIds)].filter((id) => get().sessions.some((s) => s.id === id));
    let next = 0;
    // Bound simultaneous native cleanup; one busy mount or failed disconnect
    // does not stop the rest. Existing per-session deduplication still applies.
    await Promise.all(
      Array.from({ length: Math.min(4, ids.length) }, async () => {
        while (next < ids.length) await get().disconnect(ids[next++]!);
      }),
    );
    const live = new Set(get().sessions.map((session) => session.id));
    return { closed: ids.filter((id) => !live.has(id)), failed: ids.filter((id) => live.has(id)) };
  },

  forget: (sessionId, reason) => {
    sessionVersion += 1;
    useMonitor.getState().forget(sessionId);
    set((state) => {
      const session = state.sessions.find((item) => item.id === sessionId);
      return {
        sessions: state.sessions.filter((item) => item.id !== sessionId),
        history: session
          ? recordSessionEvent(state.history, session, "ended", reason)
          : state.history,
      };
    });
  },
}));
