import { matchesSavedDesktopTarget, type DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { Host } from "@/lib/api/types";
import type { RdpConnectionTarget } from "@/lib/api/rdp";

function toSavedRdpTarget(target: RdpConnectionTarget): DesktopHostTarget | null {
  if (!target.hostId) return null;
  return {
    hostId: target.hostId,
    protocol: "rdp",
    host: target.host,
    port: target.port,
    username: target.username ?? "",
  };
}

export function matchesSavedRdpConnection(
  expected: DesktopHostTarget,
  actual: RdpConnectionTarget,
  host: Host | undefined,
) {
  const connected = toSavedRdpTarget(actual);
  return Boolean(
    connected &&
    matchesSavedDesktopTarget(expected, host) &&
    matchesSavedDesktopTarget(connected, host),
  );
}
