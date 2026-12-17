import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  scrollVirtualListToKey,
  VirtualList,
  VIRTUAL_LIST_OVERSCAN,
} from "@/features/sftp/page/virtualList";

const rows = Array.from({ length: 100 }, (_, index) => ({ key: `row-${index}` }));

function mountList() {
  const renderRow = vi.fn((row: (typeof rows)[number]) => <input data-row={row.key} />);
  const content = (items: typeof rows, pinnedKeys?: string[]) => (
    <div data-testid="scroll" style={{ overflowY: "auto" }}>
      <VirtualList rows={items} rowHeight={26} pinnedKeys={pinnedKeys} renderRow={renderRow} />
    </div>
  );
  const view = render(content(rows));
  const scroll = view.getByTestId("scroll");
  const list = scroll.firstElementChild as HTMLElement;
  vi.spyOn(list, "getBoundingClientRect").mockImplementation(
    () => ({ top: -scroll.scrollTop }) as DOMRect,
  );
  vi.spyOn(scroll, "getBoundingClientRect").mockReturnValue({ top: 0 } as DOMRect);
  const resize = (height: number) => {
    Object.defineProperty(scroll, "clientHeight", { configurable: true, value: height });
    fireEvent.resize(window);
  };
  return {
    scroll,
    resize,
    renderRow,
    row: (index: number) => scroll.querySelector<HTMLInputElement>(`[data-row='row-${index}']`),
    update: (items: typeof rows, pins?: string[]) => view.rerender(content(items, pins)),
    unmount: view.unmount,
  };
}

describe("VirtualList", () => {
  it("renders the viewport with overscan and keeps path positioning available", () => {
    const { scroll, resize, row } = mountList();
    resize(52);
    expect(scroll.querySelectorAll("[data-row]")).toHaveLength(10);
    expect(row(0)).toBeTruthy();
    expect(row(10)).toBeNull();

    scroll.scrollTop = 26 * 50;
    fireEvent.scroll(scroll);
    expect(row(0)).toBeNull();
    expect(row(50)).toBeTruthy();

    act(() => {
      expect(scrollVirtualListToKey(scroll, "row-90")).toBe(true);
    });
    expect(row(90)).toBeTruthy();
  });

  it("does not render a full restored listing before the first viewport measurement", () => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(52);
    const { renderRow, row } = mountList();
    expect(row(0)).toBeTruthy();
    expect(renderRow.mock.calls.some(([item]) => item.key === "row-99")).toBe(false);
  });

  it("bounds work while hidden and restores a scrolled pane", () => {
    const { renderRow, resize, row, scroll } = mountList();
    const limit = 2 + 2 * VIRTUAL_LIST_OVERSCAN;
    expect(renderRow.mock.calls.length).toBeLessThanOrEqual(limit);
    resize(52);
    scroll.scrollTop = 26 * 50;
    fireEvent.scroll(scroll);
    renderRow.mockClear();
    resize(0);
    expect(renderRow.mock.calls.length).toBeLessThanOrEqual(limit);
    expect(scroll.querySelectorAll("[data-row]").length).toBeLessThanOrEqual(limit);
    resize(52);
    expect(row(50)).toBeTruthy();
    expect(scroll.scrollTop).toBe(26 * 50);
  });

  it("handles empty and small listings and releases its scroll handle on unmount", () => {
    const { scroll, update, unmount } = mountList();
    update([]);
    expect(scroll.querySelector("[data-row]")).toBeNull();
    scroll.scrollTop = 0;
    update(rows.slice(0, 3));
    expect(scroll.querySelectorAll("[data-row]")).toHaveLength(3);
    unmount();
    expect(scrollVirtualListToKey(scroll, "row-0")).toBe(false);
  });

  it("keeps a distant rename input mounted without rendering the intervening rows", () => {
    const { resize, row, scroll, update } = mountList();
    resize(52);
    const editor = row(0)!;
    editor.focus();
    editor.value = "draft.txt";
    update(rows, ["row-0", "row-0", "row-50", "row-99", "missing"]);
    scroll.scrollTop = 26 * 50;
    fireEvent.scroll(scroll);
    const rendered = scroll.querySelectorAll<HTMLElement>("[data-row]");
    expect(rendered).toHaveLength(2 + 2 * VIRTUAL_LIST_OVERSCAN + 2);
    expect(rendered[0]).toBe(editor);
    expect(rendered[rendered.length - 1]).toBe(row(99));
    expect(row(50)?.parentElement?.style.top).toBe(`${26 * 50}px`);
    expect(document.activeElement).toBe(editor);
    expect(editor.value).toBe("draft.txt");
    update(rows);
    expect(row(0)).toBeNull();
    expect(row(99)).toBeNull();
    expect(row(50)).toBeTruthy();
  });
});
