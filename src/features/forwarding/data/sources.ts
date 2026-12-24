import { useMemo, useSyncExternalStore } from "react";
import { habitStorage, subscribeHabits } from "@/lib/habits/storage";

export const FORWARDING_SOURCES_KEY = "tunnelde.forwarding.sources";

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

export function importForwardingHost(hostId: string): void {
  if (!hostId) return;
  const ids = forwardingSourceIds();
  if (ids.includes(hostId)) return;
  habitStorage.setItem(FORWARDING_SOURCES_KEY, JSON.stringify([...ids, hostId]));
}

export function useForwardingSourceIds(): readonly string[] {
  const raw = useSyncExternalStore(subscribeHabits, readRaw, readRaw);
  return useMemo(() => parse(raw), [raw]);
}
