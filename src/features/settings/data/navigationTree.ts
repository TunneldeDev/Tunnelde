import type { Settings } from "@/lib/api/types";

export interface SettingsNavigationNode {
  id: string;
  label: string;
  onSelect(): void;
  controls?: string;
  children?: SettingsNavigationNode[];
  childrenClassName?: string;
}

/** Remove descendants from the data before rendering, including their focus targets. */
export function pruneSettingsNavigation(
  nodes: SettingsNavigationNode[],
  depth: Settings["settingsNavigationDepth"],
): SettingsNavigationNode[] {
  const limit = depth === "full" ? Infinity : Number(depth);
  const visit = (entries: SettingsNavigationNode[], level: number): SettingsNavigationNode[] =>
    entries.map((node) => ({
      ...node,
      children: level < limit && node.children ? visit(node.children, level + 1) : undefined,
    }));
  return visit(nodes, 1);
}

/** Resolve against the full tree so a pruned active destination retains its visible ancestor. */
export function visibleSettingsNavigationId(
  nodes: SettingsNavigationNode[],
  activeId: string | null,
  depth: Settings["settingsNavigationDepth"],
): string | null {
  const path = (entries: SettingsNavigationNode[]): string[] | null => {
    for (const node of entries) {
      if (node.id === activeId) return [node.id];
      const child = node.children && path(node.children);
      if (child) return [node.id, ...child];
    }
    return null;
  };
  const ancestors = path(nodes);
  if (!ancestors) return null;
  const limit = depth === "full" ? ancestors.length : Number(depth);
  return ancestors[Math.min(limit, ancestors.length) - 1] ?? null;
}
