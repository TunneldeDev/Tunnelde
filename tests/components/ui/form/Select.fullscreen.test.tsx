import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Select } from "@/components/ui/form/Select";

const options = [
  { value: "en", label: "English" },
  { value: "ca", label: "Cantonese" },
  { value: "zh", label: "Chinese" },
];

afterEach(() => {
  Reflect.deleteProperty(document, "fullscreenElement");
});

function scene() {
  const change = vi.fn();
  let fullscreen: Element | null = null;
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => fullscreen,
  });
  render(
    <>
      <section data-testid="owner">
        <Select
          label="Language"
          value="en"
          options={options}
          onChange={change}
          footerAction={{ label: "Add language", onSelect: vi.fn() }}
        />
        <button>Next</button>
      </section>
      <section data-testid="unrelated" />
    </>,
  );
  return {
    change,
    owner: screen.getByTestId("owner"),
    unrelated: screen.getByTestId("unrelated"),
    trigger: screen.getByRole("button", { name: "Language" }),
    setFullscreen: (element: Element | null) => {
      fullscreen = element;
    },
  };
}

describe("Select fullscreen ownership", () => {
  it("portals into the fullscreen ancestor and restores trigger focus after selection", () => {
    const { owner, trigger, change, setFullscreen } = scene();
    setFullscreen(owner);
    fireEvent.click(trigger);
    expect(screen.getByRole("listbox").parentElement?.parentElement).toBe(owner);
    fireEvent.click(screen.getByRole("option", { name: "Chinese" }));
    expect(change).toHaveBeenCalledWith("zh");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps typeahead and footer keyboard navigation in the owning fullscreen element", () => {
    const { owner, trigger, change, setFullscreen } = scene();
    setFullscreen(owner);
    fireEvent.keyDown(trigger, { key: "c" });
    expect(screen.getByRole("listbox").parentElement?.parentElement).toBe(owner);
    expect(trigger.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: "Cantonese" }).id,
    );
    fireEvent.keyDown(trigger, { key: "h" });
    expect(trigger.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: "Chinese" }).id,
    );
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(change).toHaveBeenCalledWith("zh");
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "Tab" });
    const footer = screen.getByRole("button", { name: "Add language" });
    expect(document.activeElement).toBe(footer);
    fireEvent.keyDown(footer, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next" }));
  });

  it("keeps an unrelated Select out of another element's fullscreen host", () => {
    const { unrelated, trigger, setFullscreen } = scene();
    setFullscreen(unrelated);
    fireEvent.click(trigger);
    expect(screen.getByRole("listbox").parentElement?.parentElement).toBe(document.body);
  });

  it("keeps footer Tab focus inside fullscreen when the next document control is outside it", () => {
    const { owner, unrelated, trigger, setFullscreen } = scene();
    unrelated.append(screen.getByRole("button", { name: "Next" }));
    setFullscreen(owner);
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "Tab" });
    fireEvent.keyDown(screen.getByRole("button", { name: "Add language" }), { key: "Tab" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it.each([
    { entering: true, footerFocused: false },
    { entering: true, footerFocused: true },
    { entering: false, footerFocused: false },
    { entering: false, footerFocused: true },
  ])(
    "dismisses an open popup across fullscreen changes (entering=$entering, footer=$footerFocused)",
    ({ entering, footerFocused }) => {
      const { owner, trigger, change, setFullscreen } = scene();
      setFullscreen(entering ? null : owner);
      fireEvent.click(trigger);
      if (footerFocused) fireEvent.keyDown(trigger, { key: "Tab" });
      setFullscreen(entering ? owner : null);
      if (footerFocused && entering) {
        fireEvent.blur(screen.getByRole("button", { name: "Add language" }), {
          relatedTarget: null,
        });
        expect(screen.getByRole("listbox")).toBeTruthy();
      }
      fireEvent(document, new Event("fullscreenchange"));
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(change).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);
      fireEvent.click(trigger);
      expect(screen.getByRole("listbox").parentElement?.parentElement).toBe(
        entering ? owner : document.body,
      );
    },
  );

  it.each([true, false])(
    "preserves an intentional focus move during fullscreen change (entering=%s)",
    (entering) => {
      const { owner, trigger, setFullscreen } = scene();
      const next = screen.getByRole("button", { name: "Next" });
      setFullscreen(entering ? null : owner);
      fireEvent.click(trigger);
      fireEvent.keyDown(trigger, { key: "Tab" });
      act(() => {
        setFullscreen(entering ? owner : null);
        next.focus();
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(document.activeElement).toBe(next);
    },
  );
});
