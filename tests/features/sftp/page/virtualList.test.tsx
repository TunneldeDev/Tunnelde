import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { scrollVirtualListToKey, VirtualList } from "@/features/sftp/page/virtualList";

const rows = Array.from({ length: 100 }, (_, index) => ({ key: `row-${index}` }));

describe("VirtualList", () => {
  it("renders the viewport with overscan and keeps path positioning available", () => {
    const view = render(
      <div data-testid="scroll" style={{ overflowY: "auto" }}>
        <VirtualList
          rows={rows}
          rowHeight={26}
          renderRow={(row) => <span data-row={row.key}>{row.key}</span>}
        />
      </div>,
    );
    const scroll = view.getByTestId("scroll");
    const list = scroll.firstElementChild as HTMLElement;
    Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 52 });
    vi.spyOn(list, "getBoundingClientRect").mockImplementation(
      () => ({ top: -scroll.scrollTop }) as DOMRect,
    );
    vi.spyOn(scroll, "getBoundingClientRect").mockReturnValue({ top: 0 } as DOMRect);

    fireEvent.scroll(scroll);
    expect(scroll.querySelectorAll("[data-row]")).toHaveLength(10);
    expect(scroll.querySelector("[data-row='row-0']")).toBeTruthy();
    expect(scroll.querySelector("[data-row='row-10']")).toBeNull();

    scroll.scrollTop = 26 * 50;
    fireEvent.scroll(scroll);
    expect(scroll.querySelector("[data-row='row-0']")).toBeNull();
    expect(scroll.querySelector("[data-row='row-50']")).toBeTruthy();

    act(() => {
      expect(scrollVirtualListToKey(scroll, "row-90")).toBe(true);
    });
    expect(scroll.querySelector("[data-row='row-90']")).toBeTruthy();
  });
});
