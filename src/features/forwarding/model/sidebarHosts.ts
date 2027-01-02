import type { SidebarProxy } from "../data/sidebarProxies";
import type { Group, Host } from "@/lib/api/types";
import type { HostColumnSource } from "@/lib/hosts/columns";
import { FORWARDING_HOST_SEARCH_FIELDS } from "@/lib/search/definitions";
import {
  matchesSearch,
  matchesSearchNumberPrefix,
  parseSearchQuery,
  searchText,
} from "@/lib/search/query";
import type { SidebarForwardingHostStatus } from "../runtime/sidebarForwardingData";
import type { ForwardInfo } from "./contract";

export type ForwardingListHost = HostColumnSource &
  Partial<Pick<Host, "favorite" | "color" | "tags">>;

// Window snapshots intentionally omit private host metadata.
export const windowHostFields = FORWARDING_HOST_SEARCH_FIELDS.filter(
  ({ key }) => !["tag", "group"].includes(key),
).map((field) =>
  field.key === "is"
    ? { ...field, values: field.values?.filter(({ value }) => value !== "favorite") }
    : field,
);

export function forwardingHostIndex(
  groups: readonly Group[],
  rules: readonly ForwardInfo[],
  proxiesByHost?: ReadonlyMap<string, SidebarProxy[]>,
) {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const groupPaths = new Map<string, string>();
  for (const group of groups) {
    let current: Group | undefined = group;
    const visited = new Set<string>();
    const names = [];
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      names.push(current.name);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    groupPaths.set(group.id, names.reverse().join(" / "));
  }
  const byHost = new Map<string, ForwardInfo[]>();
  for (const rule of rules) {
    const entries = byHost.get(rule.hostId) ?? [];
    entries.push(rule);
    byHost.set(rule.hostId, entries);
  }
  return { groupPaths, byHost, proxiesByHost };
}

export function filterForwardingHosts<H extends ForwardingListHost>(
  hosts: readonly H[],
  index: ReturnType<typeof forwardingHostIndex>,
  status: ReadonlyMap<string, SidebarForwardingHostStatus>,
  query: string,
  fields = FORWARDING_HOST_SEARCH_FIELDS,
) {
  if (!query.trim()) return [...hosts];
  const parsed = parseSearchQuery(query, fields);
  return hosts.filter((host) => {
    const group = index.groupPaths.get(host.groupId ?? "") ?? "";
    const rules = index.byHost.get(host.id) ?? [];
    const proxies = index.proxiesByHost?.get(host.id) ?? [];
    const ports = [
      ...rules.flatMap((rule) => [rule.bindPort, rule.targetPort]),
      ...proxies.flatMap((group) => group.ports),
    ];
    if (host.port) ports.push(host.port);
    const names = [...rules.map((rule) => rule.name), ...proxies.map((group) => group.name)];
    const tags = host.tags ?? [];
    const activity = status.get(host.id);
    const is = host.favorite ? ["favorite"] : [];
    if (activity?.runningCount || activity?.proxyRunningCount) is.push("running");
    if (activity?.startableCount || activity?.proxyStoppedCount) is.push("stopped");
    return matchesSearch(
      parsed,
      [
        host.name,
        host.host,
        host.username,
        host.protocol ?? "ssh",
        group,
        ...tags,
        ...names,
        ...ports,
      ].join("\n"),
      {
        tag: tags,
        is,
        name: (value) => searchText(host.name).includes(value),
        host: (value) => searchText(host.host).includes(value),
        user: host.username,
        port: (value) => ports.some((port) => matchesSearchNumberPrefix(port, value)),
        protocol: host.protocol ?? "ssh",
        group: (value) => searchText(group).includes(value),
        rule: (value) => names.some((name) => searchText(name).includes(value)),
      },
    );
  });
}
