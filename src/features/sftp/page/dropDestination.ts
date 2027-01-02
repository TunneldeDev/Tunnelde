import type { Listing } from "@/lib/api/types";
import type { PaneId, PaneModel } from "./model";

type DropEffect = "copy" | "move" | "none";

export interface DropDestination {
  pane: PaneId;
  column: Listing;
  path: string;
  bounds: { left: number; top: number; width: number; height: number };
  folder?: { name: string; top: number; height: number };
}

export interface DropPreview extends DropDestination {
  effect: DropEffect;
  currentEffect: DropEffect;
}

function clientBox(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const left = rect.left + element.clientLeft;
  const top = rect.top + element.clientTop;
  return { left, top, right: left + element.clientWidth, bottom: top + element.clientHeight };
}

// Details scrolls the whole table under a sticky header. Each Miller column
// scrolls its own body, which can also be clipped by the horizontal scroller.
function dropViewport(column: HTMLElement) {
  const miller = column.closest<HTMLElement>(".sftp-miller");
  const scroll = miller ? column : column.closest<HTMLElement>(".sftp-pane__scroll");
  if (!scroll?.parentElement) return null;
  const box = clientBox(scroll);
  if (miller) {
    const clip = clientBox(miller);
    box.left = Math.max(box.left, clip.left);
    box.right = Math.min(box.right, clip.right);
    box.top = Math.max(box.top, clip.top);
    box.bottom = Math.min(box.bottom, clip.bottom);
  } else {
    const heading = scroll.querySelector(".sftp-columns");
    if (heading) box.top = Math.max(box.top, heading.getBoundingClientRect().bottom);
  }
  const frame = scroll.parentElement.getBoundingClientRect();
  return {
    ...box,
    bounds: {
      left: box.left - frame.left,
      top: box.top - frame.top,
      width: box.right - box.left,
      height: box.bottom - box.top,
    },
  };
}

export function dropDestination(
  page: HTMLElement | null,
  panes: Record<PaneId, PaneModel>,
  element: Element | null,
  x: number,
  y: number,
): DropDestination | null {
  if (!element) return null;
  const column = element.closest<HTMLElement>("[data-column-path]");
  const pane = column?.closest<HTMLElement>("[data-pane]");
  if (!column || !pane || !page?.contains(pane)) return null;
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

  // Validate the hit before choosing either side. A virtual spacer between
  // windows of rows isn't empty directory space.
  const row = element.closest<HTMLElement>(".sftp-row");
  if (!row && element !== column && !element.closest(".sftp-pane__empty")) return null;
  const rowPath = row?.dataset.path;
  const entry = row && listing.entries.find((item) => item.path === rowPath);
  if (row && !entry) return null;

  const viewport = dropViewport(column);
  if (!viewport) return null;
  const { left, top, right, bottom, bounds } = viewport;
  if (x < left || x >= right || y < top || y >= bottom) return null;
  const target = { pane: id, column: listing, path: listing.path, bounds } as const;
  const rect = row?.getBoundingClientRect();
  if (rect?.height && (y < rect.top || y >= rect.bottom)) return null;
  if (rect?.width && (x < rect.left || x >= rect.right)) return null;
  if (!entry?.isDir || !rect || x >= left + (bounds.width * 2) / 3) return target;

  return {
    ...target,
    path: entry.path,
    folder: { name: entry.name, top: rect.top - top, height: rect.height },
  };
}
