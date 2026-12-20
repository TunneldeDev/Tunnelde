import type { VncTarget } from "@/lib/api/vnc";
import { validHost } from "@/features/connect/methods/validation";
import type { WorkspaceTab } from "./model";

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
