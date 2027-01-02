import type { SidebarProxy } from "../data/sidebarProxies";
import type { ForwardingReadData } from "../data/readModel";
import type { ForwardInfo } from "../model/contract";
import { forwardingCanStart } from "./startEligibility";

export interface SidebarForwardingHostStatus {
  runningCount: number;
  startableCount: number;
  stoppableCount: number;
  startingCount: number;
  retryingCount: number;
  proxyRunningCount?: number;
  proxyStoppedCount?: number;
}

type SidebarRule = { rule: ForwardInfo; startable: boolean; stoppable: boolean };

export function indexSidebarForwarding<
  T extends { id: string; source?: unknown; protocol?: string },
>(
  hosts: readonly T[],
  rules: readonly ForwardInfo[],
  sessions: ForwardingReadData["sessions"],
  proxies: readonly SidebarProxy[] = [],
) {
  const eligibleHosts = new Map<string, T>();
  const statusByHostId = new Map<string, SidebarForwardingHostStatus>();
  for (const host of hosts) {
    if (host.source || (host.protocol ?? "ssh") !== "ssh") continue;
    eligibleHosts.set(host.id, host);
    statusByHostId.set(host.id, {
      runningCount: 0,
      startableCount: 0,
      stoppableCount: 0,
      startingCount: 0,
      retryingCount: 0,
    });
  }

  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const rulesById = new Map<string, SidebarRule>();
  const byHost = new Map<string, SidebarRule[]>();
  for (const rule of rules) {
    const status = statusByHostId.get(rule.hostId);
    if (!status || rulesById.has(rule.id)) continue;
    const session = rule.sessionId ? sessionsById.get(rule.sessionId) : undefined;
    const running = rule.active && session?.hostId === rule.hostId;
    const phase = rule.automationStatus?.phase;
    const starting = phase === "starting";
    const retrying = phase === "retrying";
    // The listener and session feeds reconcile independently. A listener that
    // is still reported active should not be restarted while they catch up.
    const startable =
      !!rule.revision && forwardingCanStart(rule, rule.active || phase === "running");
    const stoppable =
      running &&
      session?.purpose === "forwarding" &&
      !!rule.revision &&
      !!rule.runtimeId &&
      !starting &&
      !retrying;

    if (running) status.runningCount++;
    if (starting) status.startingCount++;
    if (retrying) status.retryingCount++;
    if (startable) status.startableCount++;
    if (stoppable) status.stoppableCount++;
    const entry = { rule, startable, stoppable };
    rulesById.set(rule.id, entry);
    const group = byHost.get(rule.hostId);
    if (group) group.push(entry);
    else byHost.set(rule.hostId, [entry]);
  }

  const proxyById = new Map<string, SidebarProxy>();
  const proxiesByHost = new Map<string, SidebarProxy[]>();
  for (const proxy of proxies) {
    const status = statusByHostId.get(proxy.hostId);
    if (!status || proxyById.has(proxy.id) || !proxy.revision) continue;
    proxyById.set(proxy.id, proxy);
    const bucket = proxiesByHost.get(proxy.hostId) ?? [];
    bucket.push(proxy);
    proxiesByHost.set(proxy.hostId, bucket);
    if (proxy.sessionId) status.proxyRunningCount = (status.proxyRunningCount ?? 0) + 1;
    else status.proxyStoppedCount = (status.proxyStoppedCount ?? 0) + 1;
  }
  return {
    proxyById,
    proxiesByHost,
    hosts: eligibleHosts,
    rules: rulesById,
    byHost,
    statusByHostId: statusByHostId as ReadonlyMap<string, SidebarForwardingHostStatus>,
  };
}
