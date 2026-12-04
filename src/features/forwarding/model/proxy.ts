export type ProxyMissPolicy = "direct" | "remote" | "reject";
export type ProxyRouteMode = "group" | "dedicated";

export interface ProxyGroup {
  id: string;
  hostId: string;
  name: string;
  listenHost: string;
  listenPort: number;
  socksEnabled: boolean;
  httpPort: number;
  httpEnabled: boolean;
  mixedPort: number;
  mixedEnabled: boolean;
  authMode: "none" | "password";
  authUsername: string;
  missPolicy: ProxyMissPolicy;
  autoStart: boolean;
  autoRetry: boolean;
  revision: string;
}
export interface ProxyGroupInput extends Omit<ProxyGroup, "revision"> {
  authPassword?: string | null;
}
export type ProxyPortMatch = number | { start: number; end: number };

export interface ProxyRoute {
  id: string;
  groupId: string;
  name: string;
  mode: ProxyRouteMode;
  matchHost: string;
  matchPort?: number | null;
  matchPorts?: ProxyPortMatch[];
  targetHost: string;
  targetPort?: number | null;
  bindHost?: string | null;
  bindPort?: number | null;
  revision: string;
}
export interface ProxyRuntime {
  groupId: string;
  hostId: string;
  sessionId: string;
  socksEndpoint: string | null;
  httpEndpoint: string | null;
  mixedEndpoint: string | null;
  activeConnections: number;
  exposureWarning: boolean;
  startedAt: number;
  revision: string;
}
export interface ProxyConnection {
  id: string;
  groupId: string;
  routeId: string | null;
  source: string;
  target: string;
  bytesUp: number;
  bytesDown: number;
  startedAt: number;
  status: string;
  error: string | null;
}

export function formatMatchPorts(route: Pick<ProxyRoute, "matchPort" | "matchPorts">): string {
  if (route.matchPort != null) return String(route.matchPort);
  return (route.matchPorts ?? [])
    .map((port) => (typeof port === "number" ? String(port) : `${port.start}-${port.end}`))
    .join(", ");
}

export function parseMatchPorts(input: string): ProxyPortMatch[] | null {
  if (!input.trim()) return [];
  const entries = input.split(/[,，、]/);
  if (entries.length > 64) return null;
  const ports: ProxyPortMatch[] = [];
  for (const entry of entries) {
    const match = /^(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/.exec(entry.trim());
    if (!match) return null;
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start < 1 || end < start || end > 65535) return null;
    ports.push(start === end ? start : { start, end });
  }
  return ports;
}
