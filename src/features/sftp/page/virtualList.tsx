import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

export const VIRTUAL_LIST_OVERSCAN = 8;

export interface VirtualListRow {
  key: string;
}

interface VirtualListHandle {
  scrollToKey: (key: string) => void;
}

const handles = new WeakMap<HTMLElement, VirtualListHandle>();

export function scrollVirtualListToKey(element: HTMLElement | null, key: string): boolean {
  const handle = element ? handles.get(element) : undefined;
  if (!handle) return false;
  handle.scrollToKey(key);
  return true;
}

function scrollContainer(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent) {
    const overflow = getComputedStyle(parent).overflowY;
    if (overflow === "auto" || overflow === "scroll") return parent;
    parent = parent.parentElement;
  }
  return null;
}

function listTop(list: HTMLElement, scroll: HTMLElement): number {
  return list.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
}

export function VirtualList<T extends VirtualListRow>({
  pinnedKeys = [],
  renderRow,
  rowHeight,
  rows,
}: {
  pinnedKeys?: readonly string[];
  renderRow: (row: T, index: number) => ReactNode;
  rowHeight: number;
  rows: readonly T[];
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const keyToIndex = useMemo(() => new Map(rows.map((row, index) => [row.key, index])), [rows]);
  const [range, setRange] = useState({ start: 0, end: VIRTUAL_LIST_OVERSCAN });

  useLayoutEffect(() => {
    const list = listRef.current;
    const scroll = list && (scrollContainer(list) ?? list.parentElement);
    if (!list || !scroll) return;
    const update = () => {
      // Hidden panes retain their last window until ResizeObserver can measure them again.
      const height = scroll.clientHeight;
      if (!height) return;
      const top = Math.max(0, scroll.scrollTop - listTop(list, scroll));
      const start = Math.max(0, Math.floor(top / rowHeight) - VIRTUAL_LIST_OVERSCAN);
      const end = Math.ceil((top + height) / rowHeight) + VIRTUAL_LIST_OVERSCAN;
      setRange((previous) =>
        previous.start === start && previous.end === end ? previous : { start, end },
      );
    };
    const handle: VirtualListHandle = {
      scrollToKey: (key) => {
        const index = keyToIndex.get(key);
        if (index === undefined) return;
        scroll.scrollTop = listTop(list, scroll) + index * rowHeight;
        update();
      },
    };
    const owners = [list.parentElement, scroll].filter(
      (element): element is HTMLElement => element !== null,
    );
    owners.forEach((element) => handles.set(element, handle));
    scroll.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(scroll);
    update();
    return () => {
      scroll.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      observer?.disconnect();
      owners.forEach((element) => {
        if (handles.get(element) === handle) handles.delete(element);
      });
    };
  }, [keyToIndex, rowHeight]);

  // Keep the rename editor in document order without mounting the gap to the viewport.
  const indices: number[] = [];
  for (let index = range.start; index < range.end && index < rows.length; index++) {
    indices.push(index);
  }
  if (pinnedKeys.length) {
    for (const key of new Set(pinnedKeys)) {
      const index = keyToIndex.get(key);
      if (index !== undefined && (index < range.start || index >= range.end)) indices.push(index);
    }
    indices.sort((a, b) => a - b);
  }

  return (
    <div
      ref={listRef}
      className="sftp-virtual-list"
      data-virtual-list="true"
      style={{ height: rows.length * rowHeight, position: "relative" }}
    >
      {indices.map((index) => {
        const row = rows[index]!;
        return (
          <div
            key={row.key}
            className="sftp-virtual-list__row"
            style={{
              height: rowHeight,
              left: 0,
              position: "absolute",
              right: 0,
              top: index * rowHeight,
            }}
          >
            {renderRow(row, index)}
          </div>
        );
      })}
    </div>
  );
}
