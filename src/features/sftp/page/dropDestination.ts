import type { Listing } from "@/lib/api/types";
import type { PaneId, PaneModel } from "./model";

export interface DropDestination {
  pane: PaneId;
  column: Listing;
  path: string;
  folder?: string;
  left: number;
  width: number;
}

export interface DropPreview extends DropDestination {
  effect: "copy" | "move" | "none";
}

// In details view a row can be wider than the scroller. In column view even
// the column itself can be partially offscreen. Exclude the scrollbar in both.
function visibleRow(row: HTMLElement) {
  const box = row.getBoundingClientRect();
  const viewport = row.closest<HTMLElement>(".sftp-miller, .sftp-details .sftp-pane__scroll");
  if (!viewport) return { left: box.left, offset: 0, width: box.width };
  const bounds = viewport.getBoundingClientRect();
  const left = Math.max(box.left, bounds.left + viewport.clientLeft);
  const right = Math.min(box.right, bounds.left + viewport.clientLeft + viewport.clientWidth);
  return { left, offset: left - box.left, width: Math.max(0, right - left) };
}

export function dropDestination(
  page: HTMLElement | null,
  panes: Record<PaneId, PaneModel>,
  element: Element | null,
  x: number,
): DropDestination | null {
  // Only a live listing is a target. Never guess the current path for
  // navigation controls, column headers or a stale column/row.
  const column = element?.closest<HTMLElement>("[data-column-path]");
  const pane = column?.closest<HTMLElement>("[data-pane]");
  if (!column || !pane || !page?.contains(pane)) return null;
  // A virtual spacer can be exposed for a frame while scrolling. It is
  // reserved for rows and must never be interpreted as empty directory space.
  if (element?.matches("[data-virtual-list]")) return null;
  const id = pane.dataset.pane;
  if (id !== "a" && id !== "b") return null;
  const { state } = panes[id];
  if (state.busy || !state.listing || state.error) return null;
  const path = column.dataset.columnPath;
  const listing =
    state.listing.path === path
      ? state.listing
      : state.ancestors.find((item) => item.path === path);
  if (!listing) return null;

  const target = { pane: id, column: listing, path: listing.path, left: 0, width: 0 } as const;
  const row = element?.closest<HTMLElement>("[data-path]");
  if (!row) return target;
  const rowPath = row.dataset.path;
  const entry = listing.entries.find((item) => item.path === rowPath);
  if (!entry) return null;
  if (!entry.isDir) return target;

  const { left, offset, width } = visibleRow(row);
  const current = width > 0 && x >= left + (width * 2) / 3;
  return {
    ...target,
    folder: entry.path,
    path: current ? listing.path : entry.path,
    left: offset,
    width,
  };
}
