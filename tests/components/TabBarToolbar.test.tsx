import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { TabBarToolbar } from "@/components/layout/panes/TabBarToolbar";

const toolbarStyles = readFileSync("src/components/layout/panes/tabBar.css", "utf8");

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it("commits responsive overflow before the resize callback returns and retains controls", () => {
  let resize!: ResizeObserverCallback;
  let headerWidth = 900;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains("pane__header") ? headerWidth : 0;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return { width: this.dataset.contributionId ? 70 : 0 } as DOMRect;
  });
  const execute = vi.fn();
  const items = ["Copy", "Clear", "Search"].map((label) => ({
    id: label,
    group: "terminal",
    content: <button onClick={execute}>{label}</button>,
    actions: [{ label, onSelect: execute }],
  }));
  const view = render(
    <div className="pane__header">
      <TabBarToolbar items={items} placement="trailing" />
      <div className="pane__actions" />
    </div>,
  );
  const toolbar = view.container.querySelector<HTMLElement>(".tabbar-contributions")!;
  const copy = screen.getByRole("button", { name: "Copy" });
  expect(toolbar.style.width).toBe("210px");
  try {
    act(() => {
      headerWidth = 300;
      resize([], {} as ResizeObserver);
      // Assert inside act: deferred React work must not wait for act to flush.
      expect(toolbar.style.width).toBe("100px");
      expect(toolbar.querySelectorAll(".is-overflowed")).toHaveLength(2);
      expect(screen.getByRole("button", { name: "tab.actions" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "tab.actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear" }));
    expect(execute).toHaveBeenCalledOnce();
    act(() => {
      headerWidth = 900;
      resize([], {} as ResizeObserver);
      expect(toolbar.style.width).toBe("210px");
      expect(toolbar.querySelectorAll(".is-overflowed")).toHaveLength(0);
      expect(screen.queryByRole("button", { name: "tab.actions" })).toBeNull();
    });
    expect(screen.getByRole("button", { name: "Copy" })).toBe(copy);
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("does not animate responsive toolbar geometry but keeps decorative transitions", () => {
  const style = document.createElement("style");
  style.textContent = toolbarStyles;
  document.head.append(style);
  try {
    const { container } = render(
      <div className="tabbar-contributions">
        <div className="tabbar-contribution">
          <button>Action</button>
          <div className="td-select__control" />
        </div>
      </div>,
    );
    for (const wrapper of container.querySelectorAll(
      ".tabbar-contributions, .tabbar-contribution",
    )) {
      const css = getComputedStyle(wrapper);
      expect(css.transition).toBe("none");
      expect(css.animation).toBe("none");
    }
    for (const control of container.querySelectorAll("button, .td-select__control")) {
      const css = getComputedStyle(control);
      expect(css.transitionProperty.split(/\s*,\s*/)).toEqual([
        "background-color",
        "border-color",
        "color",
        "box-shadow",
        "opacity",
      ]);
    }
  } finally {
    style.remove();
  }
});
