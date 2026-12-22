import type { RdpConnectionTarget } from "@/lib/api/rdp";

export function remoteDesktopTitle(target: Pick<RdpConnectionTarget, "host" | "port">) {
  const host = target.host.includes(":") ? `[${target.host}]` : target.host;
  return `${host}:${target.port}`;
}
