import { useSyncExternalStore } from "react";
import { createRetainedListStore } from "@/lib/data/retainedListStore";
import { nativeEvents } from "@/lib/events/native";
import { isTauri } from "@/lib/api/ipc";
import { reportError } from "@/lib/diagnostics";
import type { ProxyGroup, ProxyRuntime } from "../model/proxy";
import { proxyApi } from "./proxy";

export interface SidebarProxy {
  id: string;
  hostId: string;
  name: string;
  revision: string;
  ports: number[];
  sessionId: string | null;
}

// Never forward passwords, connection lists or proxy routes into the sidebar.
export function proxyRows(groups: ProxyGroup[], runtimes: ProxyRuntime[]): SidebarProxy[] {
  const active = new Map(runtimes.map((item) => [item.groupId, item]));
  return groups.flatMap((group) => {
    const live = active.get(group.id);
    if (
      !group.revision ||
      (live &&
        (live.hostId !== group.hostId || live.revision !== group.revision || !live.sessionId))
    )
      return [];
    return [
      {
        id: group.id,
        hostId: group.hostId,
        name: group.name,
        revision: group.revision,
        ports: [
          ...(group.mixedEnabled ? [group.mixedPort] : []),
          ...(group.socksEnabled ? [group.listenPort] : []),
          ...(group.httpEnabled ? [group.httpPort] : []),
        ],
        sessionId: live?.sessionId ?? null,
      },
    ];
  });
}

// A single list for all hosts. Native save/start/stop and automatic recovery
// publish the same invalidation; an idle sidebar never polls individual hosts.
export const sidebarProxyStore = createRetainedListStore(
  async () => {
    const groups = await proxyApi.groups();
    return groups?.length ? proxyRows(groups, await proxyApi.runtime()) : [];
  },
  (refresh) => {
    const lifetime = new AbortController();
    if (isTauri())
      void nativeEvents
        .on(
          "plugin://domain-changed",
          (payload) => {
            if (payload.domain === "proxy") refresh();
          },
          lifetime.signal,
        )
        .catch((error) => {
          if (!lifetime.signal.aborted) reportError("forwarding", "observeProxies", error);
        });
    return () => lifetime.abort();
  },
);

export function useSidebarProxies() {
  return useSyncExternalStore(sidebarProxyStore.subscribe, sidebarProxyStore.getSnapshot);
}
