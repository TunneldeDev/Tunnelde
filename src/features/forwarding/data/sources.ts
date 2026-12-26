import { useMemo, useSyncExternalStore } from "react";
import { habitStorage, subscribeHabits } from "@/lib/habits/storage";
import { api } from "@/lib/api/ipc";
import type { Host } from "@/lib/api/types";
import { useForwardingHosts } from "./hosts";

export const FORWARDING_SOURCES_KEY = "tunnelde.forwarding.sources";
const FORWARDING_SOURCE_MAP_KEY = "tunnelde.forwarding.sourceMap";
const imports = new Map<string, Promise<Host>>();

function readRaw(): string {
  return habitStorage.getItem(FORWARDING_SOURCES_KEY) ?? "[]";
}

function parse(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((item): item is string => typeof item === "string"))];
  } catch {
    return [];
  }
}

export function forwardingSourceIds(): string[] {
  return parse(readRaw());
}

function sourceMap(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(habitStorage.getItem(FORWARDING_SOURCE_MAP_KEY) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        ([source, forwarding]) => typeof source === "string" && typeof forwarding === "string",
      ),
    );
  } catch {
    return {};
  }
}

export function forwardingSourceTarget(sourceId: string): string | null {
  return sourceMap()[sourceId] ?? null;
}

export function forgetForwardingHostSource(hostId: string): void {
  const mappings = sourceMap();
  const removed = new Set(Object.keys(mappings).filter((id) => mappings[id] === hostId));
  habitStorage.setItem(
    FORWARDING_SOURCES_KEY,
    JSON.stringify(forwardingSourceIds().filter((id) => !removed.has(id))),
  );
  habitStorage.setItem(
    FORWARDING_SOURCE_MAP_KEY,
    JSON.stringify(Object.fromEntries(Object.entries(mappings).filter(([id]) => !removed.has(id)))),
  );
}

export async function importForwardingHostCopy(hostId: string): Promise<Host> {
  const existingId = forwardingSourceTarget(hostId);
  if (existingId) {
    const existing = useForwardingHosts.getState().hosts.find((host) => host.id === existingId);
    if (existing) return existing;
  }
  const pending = imports.get(hostId);
  if (pending) return pending;
  const request = (async () => {
    const host = await api.forwardingHostImport(hostId);
    useForwardingHosts.getState().receiveSavedHost(host, { renameSession: false });
    const ids = forwardingSourceIds();
    if (!ids.includes(hostId))
      habitStorage.setItem(FORWARDING_SOURCES_KEY, JSON.stringify([...ids, hostId]));
    habitStorage.setItem(
      FORWARDING_SOURCE_MAP_KEY,
      JSON.stringify({ ...sourceMap(), [hostId]: host.id }),
    );
    return host;
  })();
  imports.set(hostId, request);
  try {
    return await request;
  } finally {
    if (imports.get(hostId) === request) imports.delete(hostId);
  }
}

export async function importForwardingHostCopies(
  hostIds: readonly string[],
  onImported?: (host: Host) => void,
): Promise<Host[]> {
  const results = await Promise.allSettled(
    [...new Set(hostIds)].map(async (id) => {
      const host = await importForwardingHostCopy(id);
      onImported?.(host);
      return host;
    }),
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
  return results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}

/** Upgrade the pre-scope source-id preference into real forwarding host rows. */
export async function migrateLegacyForwardingSources(availableHosts: readonly Host[]) {
  const available = new Set(
    availableHosts
      .filter((host) => !host.source && (host.protocol ?? "ssh") === "ssh")
      .map((host) => host.id),
  );
  const mappings = sourceMap();
  const pending = forwardingSourceIds().filter((id) => available.has(id) && !mappings[id]);
  await Promise.allSettled(pending.map((id) => importForwardingHostCopy(id)));
}

export function useForwardingSourceIds(): readonly string[] {
  const raw = useSyncExternalStore(subscribeHabits, readRaw, readRaw);
  return useMemo(() => parse(raw), [raw]);
}
