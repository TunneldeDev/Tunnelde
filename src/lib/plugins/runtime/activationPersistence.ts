import type { PluginInfo } from "@/lib/api/types";

const STORAGE_KEY = "tunnelde.plugins.restore-on-launch";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function restoreOnLaunchIds(): string[] | null {
  const value = storage()?.getItem(STORAGE_KEY);
  if (value === undefined || value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : [];
  } catch {
    return [];
  }
}

export function setRestoreOnLaunch(id: string, enabled: boolean): void {
  const current = restoreOnLaunchIds() ?? [];
  const next = new Set(current);
  if (enabled) next.add(id);
  else next.delete(id);
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify([...next].sort()));
  } catch {
    // Runtime activation remains usable when browser storage is unavailable.
  }
}

export function selectedRuntimePlugins(
  items: PluginInfo[],
  isEligible: (plugin: PluginInfo) => boolean,
): PluginInfo[] {
  let ids = restoreOnLaunchIds();
  if (ids === null) {
    ids = items.filter(isEligible).map((plugin) => plugin.id);
    for (const id of ids) setRestoreOnLaunch(id, true);
  }
  return items.filter((plugin) => ids!.includes(plugin.id) && isEligible(plugin));
}
