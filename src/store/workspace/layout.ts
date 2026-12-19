import { type LayoutSize } from "@/lib/session/workspace/sidebarDock";
import type { SplitDirection } from "@/lib/layout/types";
import {
  FIRST_PANE,
  type PanesState,
  type WorkspaceLayout,
  type WorkspacePane,
  type WorkspaceTab,
} from "./model";

export const pane = (id: string): WorkspacePane => ({ id, tabIds: [], activeId: null });

export function restoreFocusAfterMove() {
  if (typeof document === "undefined") return;
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !focused.closest("[data-content-tab-id]")) return;
  requestAnimationFrame(() => {
    if (
      focused.isConnected &&
      (document.activeElement === document.body || document.activeElement === focused)
    )
      focused.focus({ preventScroll: true });
  });
}

export function settle(
  panes: WorkspacePane[],
  preferred: string,
  split: SplitDirection | null,
  layout: WorkspaceLayout | undefined,
  tabs: readonly WorkspaceTab[],
): PanesState {
  const hidden = new Set(tabs.filter((tab) => tab.hidden).map((tab) => tab.id));
  // Keep a real dock target when every ordinary page has become a small window.
  const docked = panes.filter((item) => !item.floating);
  const emptyTarget = !docked.some((item) => item.tabIds.length > 0) ? docked[0]?.id : null;
  const nonEmpty = panes.filter((item) =>
    item.floating
      ? item.tabIds.length > 0
      : item.tabIds.length > 0 || item.locked || item.id === emptyTarget,
  );
  const finalPanes = (nonEmpty.length > 0 ? nonEmpty : panes.slice(0, 1)).map((item) => ({
    ...item,
    activeId:
      item.activeId && item.tabIds.includes(item.activeId) && !hidden.has(item.activeId)
        ? item.activeId
        : (item.tabIds.find((id) => !hidden.has(id)) ?? null),
  }));
  const pruned = pruneLayout(layout, new Set(finalPanes.map((item) => item.id)));
  const normalizedLayout =
    pruned && finalPanes.every((item) => layoutPanes(pruned).includes(item.id))
      ? pruned
      : linearLayout(finalPanes, split ?? "row");
  const order = layoutPanes(normalizedLayout);
  finalPanes.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const visiblePanes = finalPanes.filter(
    (item) => item.tabIds.length === 0 || item.tabIds.some((id) => !hidden.has(id)),
  );
  const activePaneId = visiblePanes.some((item) => item.id === preferred)
    ? preferred
    : (visiblePanes.find((item) => item.locked)?.id ??
      visiblePanes[0]?.id ??
      finalPanes[0]?.id ??
      FIRST_PANE);
  const active = finalPanes.find((item) => item.id === activePaneId);
  return {
    panes: finalPanes,
    activePaneId,
    activeId: active?.activeId ?? null,
    split: normalizedLayout.kind === "split" ? normalizedLayout.direction : null,
    layout: normalizedLayout,
  };
}

export function layoutPanes(layout: WorkspaceLayout): string[] {
  return layout.kind === "pane"
    ? [layout.paneId]
    : [...layoutPanes(layout.first), ...layoutPanes(layout.second)];
}

export function pruneLayout(
  layout: WorkspaceLayout | undefined,
  valid: Set<string>,
): WorkspaceLayout | null {
  if (!layout) return null;
  if (layout.kind === "pane") return valid.has(layout.paneId) ? layout : null;
  const first = pruneLayout(layout.first, valid);
  const second = pruneLayout(layout.second, valid);
  return first && second ? { ...layout, first, second } : (first ?? second);
}

/** Project the saved layout without changing its split ratios or collapsed sidebar slots. */
export function visibleWorkspaceLayout(
  layout: WorkspaceLayout,
  panes: readonly WorkspacePane[],
  tabs: readonly WorkspaceTab[],
): WorkspaceLayout {
  const hidden = new Set(tabs.filter((tab) => tab.hidden).map((tab) => tab.id));
  const visible = new Set(
    panes
      .filter(
        (item) =>
          !item.floating && (item.tabIds.length === 0 || item.tabIds.some((id) => !hidden.has(id))),
      )
      .map((item) => item.id),
  );
  return (
    pruneLayout(layout, visible) ?? {
      kind: "pane",
      paneId:
        panes.find((item) => !item.floating && item.locked)?.id ??
        panes.find((item) => !item.floating)?.id ??
        FIRST_PANE,
    }
  );
}

export function paneSizeInLayout(
  layout: WorkspaceLayout,
  paneId: string,
  size: LayoutSize,
): LayoutSize | null {
  if (layout.kind === "pane") return layout.paneId === paneId ? size : null;
  const horizontal = layout.direction === "row";
  const available = Math.max(0, (horizontal ? size.width : size.height) - 4);
  const childSize = (ratio: number): LayoutSize =>
    horizontal
      ? { width: available * ratio, height: size.height }
      : { width: size.width, height: available * ratio };
  return (
    paneSizeInLayout(layout.first, paneId, childSize(layout.ratio)) ??
    paneSizeInLayout(layout.second, paneId, childSize(1 - layout.ratio))
  );
}

export function linearLayout(panes: WorkspacePane[], direction: SplitDirection): WorkspaceLayout {
  const [first, ...rest] = panes;
  const leaf: WorkspaceLayout = { kind: "pane", paneId: first?.id ?? FIRST_PANE };
  return rest.length
    ? {
        kind: "split",
        id: crypto.randomUUID(),
        direction,
        ratio: 0.5,
        first: leaf,
        second: linearLayout(rest, direction),
      }
    : leaf;
}

export function mapLayout(
  layout: WorkspaceLayout,
  transform: (node: WorkspaceLayout) => WorkspaceLayout,
): WorkspaceLayout {
  const mapped =
    layout.kind === "split"
      ? {
          ...layout,
          first: mapLayout(layout.first, transform),
          second: mapLayout(layout.second, transform),
        }
      : layout;
  return transform(mapped);
}

export function readLayout(value: unknown, depth = 0): WorkspaceLayout | null {
  if (!value || typeof value !== "object" || depth > 20) return null;
  const node = value as Record<string, unknown>;
  if (node.kind === "pane" && typeof node.paneId === "string")
    return { kind: "pane", paneId: node.paneId };
  if (
    node.kind !== "split" ||
    typeof node.id !== "string" ||
    (node.direction !== "row" && node.direction !== "column")
  )
    return null;
  const first = readLayout(node.first, depth + 1);
  const second = readLayout(node.second, depth + 1);
  if (!first || !second || typeof node.ratio !== "number" || !Number.isFinite(node.ratio))
    return null;
  return {
    kind: "split",
    id: node.id,
    direction: node.direction,
    ratio: Math.max(0.15, Math.min(0.85, node.ratio)),
    first,
    second,
  };
}

export function withActiveTab(
  panes: WorkspacePane[],
  paneId: string,
  tabId: string,
): WorkspacePane[] {
  return panes.map((item) => (item.id === paneId ? { ...item, activeId: tabId } : item));
}

export function addTabTo(panes: WorkspacePane[], paneId: string, tabId: string): WorkspacePane[] {
  return panes.map((item) =>
    item.id === paneId ? { ...item, tabIds: [...item.tabIds, tabId], activeId: tabId } : item,
  );
}

export function insertAt(tabIds: string[], tabId: string, beforeTabId?: string | null): string[] {
  const without = tabIds.filter((id) => id !== tabId);
  if (!beforeTabId) {
    return [...without, tabId];
  }
  const index = without.indexOf(beforeTabId);
  if (index < 0) {
    return [...without, tabId];
  }
  return [...without.slice(0, index), tabId, ...without.slice(index)];
}

export function dropTab(panes: WorkspacePane[], tabId: string): WorkspacePane[] {
  return panes.map((item) => {
    if (!item.tabIds.includes(tabId)) {
      return item;
    }
    const tabIds = item.tabIds.filter((id) => id !== tabId);
    const index = item.tabIds.indexOf(tabId);
    return {
      ...item,
      tabIds,
      activeId:
        item.activeId === tabId
          ? (tabIds[Math.min(index, tabIds.length - 1)] ?? null)
          : item.activeId,
    };
  });
}
