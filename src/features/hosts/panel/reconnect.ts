import { createReviewedConnection } from "@/lib/api/connections/review";
import type { Host, SshSession } from "@/lib/api/types";
import { connectHostDirectly } from "@/lib/session/connections/connectHost";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useSsh } from "@/store/session/ssh";
import type { SessionHistory } from "@/store/session/sshHistory";
import { useDialogs } from "@/store/ui/dialogs";
import { panelPresentation } from "@/store/workspace/panelPresentation";
import { dialogAvailable } from "./execute";

/** Match the endpoint recorded by the native session, never a mutable display name. */
export function reconnectHost(
  { session, endedAt }: SessionHistory,
  sessions: readonly SshSession[],
  hosts: readonly Host[],
) {
  if (
    endedAt === null ||
    session.terminal !== true ||
    session.purpose != null ||
    session.hostId.startsWith("source:") ||
    sessions.some((live) => live.id === session.id)
  )
    return;
  return hosts.find(
    (host) =>
      host.id === session.hostId &&
      !host.source &&
      (host.protocol ?? "ssh") === "ssh" &&
      session.address === `${host.username}@${host.host}:${host.port}`,
  );
}

function resolveEndedSession(id: string) {
  const { history, sessions, connectingHostIds, disconnectingSessionIds } = useSsh.getState();
  const entry = history.find((item) => item.session.id === id);
  const host = entry && reconnectHost(entry, sessions, useHosts.getState().hosts);
  if (!host) throw new Error("ssh.connectionChanged");
  if (connectingHostIds.includes(host.id) || disconnectingSessionIds.includes(id))
    throw new Error("ssh.sessionBusy");
  dialogAvailable();
  return host;
}

/** Only main owns the host lookup, connection review and any credential prompt. */
export async function reconnectEndedSession(id: string, showMain?: () => Promise<unknown>) {
  if (showMain) {
    resolveEndedSession(id);
    await showMain();
  }
  const host = resolveEndedSession(id);
  if (useSettings.getState().settings.hostDirectConnect)
    void connectHostDirectly(host, "terminal", createReviewedConnection(host));
  else useDialogs.getState().openConnect(host, "terminal");
  const floating = panelPresentation("connections").getState();
  if (floating.open && !floating.pinned) floating.close();
}
