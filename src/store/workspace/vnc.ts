import type { VncTarget } from "@/lib/api/vnc";
import { validHost } from "@/features/connect/methods/validation";
import { matchesSavedDesktopTarget, type DesktopHostTarget } from "@/lib/api/desktopHosts";
import { useHosts } from "@/store/hosts/hosts";
import { useWorkspace } from "./index";
import type { WorkspaceTab } from "./model";

export function retainVncTarget(
  sessionId: string,
  destination: Pick<VncTarget, "host" | "port">,
  submitted: DesktopHostTarget | null,
) {
  useWorkspace.setState((state) => ({
    tabs: state.tabs.map((tab) => {
      if (tab.id !== `vnc:${sessionId}` || tab.kind !== "vnc") return tab;
      const saved =
        submitted?.protocol === "vnc" &&
        submitted.hostId === tab.hostId &&
        submitted.hostId === tab.vnc?.hostId &&
        submitted.host === tab.vnc.host &&
        submitted.port === tab.vnc.port &&
        submitted.username === (tab.vnc.username ?? "") &&
        submitted.host === destination.host &&
        submitted.port === destination.port &&
        matchesSavedDesktopTarget(
          submitted,
          useHosts.getState().hosts.find((host) => host.id === submitted.hostId),
        );
      return {
        ...tab,
        title: `${destination.host.includes(":") ? `[${destination.host}]` : destination.host}:${destination.port}`,
        hostId: saved ? submitted.hostId : null,
        vnc: {
          host: destination.host,
          port: destination.port,
          ...(saved ? { hostId: submitted.hostId, username: submitted.username } : {}),
        },
      };
    }),
  }));
}

export function vncTab(target: VncTarget): WorkspaceTab {
  return {
    id: `vnc:${crypto.randomUUID()}`,
    kind: "vnc",
    title: `${target.host.includes(":") ? `[${target.host}]` : target.host}:${target.port}`,
    hostId: target.hostId ?? null,
    pinned: false,
    vnc: { host: target.host, port: target.port, hostId: target.hostId, username: target.username },
  };
}

export function restoredVncTarget(id: string, value: unknown): VncTarget | null {
  if (
    !/^vnc:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
    !value ||
    typeof value !== "object"
  )
    return null;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.host === "string" &&
    validHost(candidate.host) &&
    typeof candidate.port === "number" &&
    Number.isInteger(candidate.port) &&
    candidate.port >= 1 &&
    candidate.port <= 65535
    ? { host: candidate.host, port: candidate.port }
    : null;
}
