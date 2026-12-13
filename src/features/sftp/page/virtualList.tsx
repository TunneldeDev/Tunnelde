import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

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

function visibleRange(
  list: HTMLElement | null,
  rows: number,
  rowHeight: number,
  pinned: ReadonlySet<string>,
  keys: readonly VirtualListRow[],
): { start: number; end: number } {
  if (!list || rows === 0) return { start: 0, end: 0 };
  const scroll = scrollContainer(list);
  if (!scroll || scroll.clientHeight === 0) return { start: 0, end: rows };
  const top = Math.max(0, scroll.scrollTop - listTop(list, scroll));
  const start = Math.max(0, Math.floor(top / rowHeight) - VIRTUAL_LIST_OVERSCAN);
  const end = Math.min(
    rows,
    Math.ceil((top + scroll.clientHeight) / rowHeight) + VIRTUAL_LIST_OVERSCAN,
  );
  let rangeStart = start;
  let rangeEnd = end;
  pinned.forEach((key) => {
    const index = keys.findIndex((row) => row.key === key);
    if (index >= 0) {
      rangeStart = Math.min(rangeStart, index);
      rangeEnd = Math.max(rangeEnd, index + 1);
    }
  });
  return { start: rangeStart, end: rangeEnd };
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
  const pinnedKey = pinnedKeys.join("\u0000");
  const [range, setRange] = useState(() => ({ start: 0, end: rows.length }));

  useLayoutEffect(() => {
    const list = listRef.current;
    const scroll = list && (scrollContainer(list) ?? list.parentElement);
    if (!list || !scroll) return;
    const pinned = new Set(pinnedKey ? pinnedKey.split("\u0000") : []);
    const update = () => {
      const next = visibleRange(list, rows.length, rowHeight, pinned, rows);
      setRange((previous) =>
        previous.start === next.start && previous.end === next.end ? previous : next,
      );
    };
    const keyToIndex = new Map(rows.map((row, index) => [row.key, index]));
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
  }, [rows, pinnedKey, rowHeight]);

  return (
    <div
      ref={listRef}
      className="sftp-virtual-list"
      data-virtual-list="true"
      style={{ height: rows.length * rowHeight, position: "relative" }}
    >
      {rows.slice(range.start, range.end).map((row, offset) => {
        const index = range.start + offset;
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
            {renderRow(row as T, index)}
          </div>
        );
      })}
    </div>
  );
}
