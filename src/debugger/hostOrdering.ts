import type { Group } from "@/lib/api/types";

export function reorderGroups(groups: readonly Group[], ids: readonly string[]): Group[] {
  const order = new Map(ids.map((id, index) => [id, index]));
  return groups
    .map((group) => ({ ...group, sortOrder: order.get(group.id) ?? group.sortOrder }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}
