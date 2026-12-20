import type { RdpConnectionTarget } from "@/lib/api/rdp";
import type { WorkspaceTab } from "./model";
import { useWorkspace } from "./index";

export function retainRemoteDesktopTarget(sessionId: string, target: RdpConnectionTarget) {
  const id = `rdp:${sessionId}`;
  const host = target.host.includes(":") ? `[${target.host}]` : target.host;
  useWorkspace.setState((state) => ({
    tabs: state.tabs.map((tab) =>
      tab.id === id && tab.kind === "rdp"
        ? {
            ...tab,
            title: `${host}:${target.port}`,
            rdp: {
              host: target.host,
              port: target.port,
              username: target.username,
              hostId: target.hostId,
            },
          }
        : tab,
    ),
  }));
}

export function remoteDesktopTab(target: RdpConnectionTarget): WorkspaceTab {
  const host = target.host.includes(":") ? `[${target.host}]` : target.host;
  return {
    id: `rdp:${crypto.randomUUID()}`,
    kind: "rdp",
    title: `${host}:${target.port}`,
    hostId: target.hostId ?? null,
    pinned: false,
    rdp: { host: target.host, port: target.port, username: target.username, hostId: target.hostId },
  };
}

export function closeRemoteDesktop(tab: WorkspaceTab) {
  if (tab.kind !== "rdp") return;
  void import("@/lib/panels/native/windowViews")
    .then(async ({ windowViews }) => {
      const client = windowViews()?.client;
      if (client) await client.rdp.close(tab.id.slice(4));
      else await import("@/lib/api/rdp").then(({ rdpApi }) => rdpApi.close(tab.id.slice(4)));
    })
    .catch(() => undefined);
}
