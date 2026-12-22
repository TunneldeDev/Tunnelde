import { StrictMode, useEffect, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

import "@/i18n/i18n";
import { Select } from "@/components/ui/form/Select";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { ToastHost } from "@/components/ui/overlay/Toast";
import { useToasts } from "@/store/ui/toasts";

afterEach(() => {
  Reflect.deleteProperty(document, "fullscreenElement");
  act(() => useToasts.setState({ items: [] }));
});

function fullscreenState() {
  let current: Element | null = null;
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => current,
  });
  return (element: Element | null) => {
    current = element;
    fireEvent(document, new Event("fullscreenchange"));
  };
}

describe("shared fullscreen overlays", () => {
  it("keeps the replacement confirmation mounted when the loading dialog retires", () => {
    const mounted = vi.fn();
    const approve = vi.fn();
    function Approval() {
      useEffect(() => {
        mounted();
      }, []);
      return (
        <button autoFocus onClick={approve}>
          Approve
        </button>
      );
    }
    const { rerender } = render(
      <Dialog key="loading" open title="Loading" closeLabel="Close" onClose={vi.fn()}>
        Loading
      </Dialog>,
    );
    rerender(
      <Dialog key="ready" open title="Ready" closeLabel="Close" onClose={vi.fn()}>
        <Approval />
      </Dialog>,
    );
    const button = screen.getByRole("button", { name: "Approve" });
    expect(mounted).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(approve).toHaveBeenCalledOnce();
  });

  it("moves existing dialog DOM into fullscreen and back while retaining drafts, focus and the opener", async () => {
    const fullscreen = fullscreenState();
    const mounted = vi.fn();
    const unmounted = vi.fn();
    function Draft() {
      const [value, setValue] = useState("draft");
      useEffect(() => {
        mounted();
        return unmounted;
      }, []);
      return (
        <input
          autoFocus
          aria-label="Draft"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      );
    }
    const { rerender, unmount } = render(<button>Open</button>);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    rerender(
      <>
        <button>Open</button>
        <section data-testid="desktop" />
        <section data-testid="other" />
        <Dialog open title="Edit" closeLabel="Close" onClose={vi.fn()}>
          <Draft />
        </Dialog>
      </>,
    );
    const dialog = screen.getByRole("dialog");
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Draft" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: "unsaved draft" } });
    input.setSelectionRange(2, 5);

    for (const host of [screen.getByTestId("desktop"), screen.getByTestId("other"), null]) {
      fullscreen(host);
      expect((host ?? document.body).contains(dialog)).toBe(true);
      expect(screen.getByRole("dialog")).toBe(dialog);
      expect(screen.getByRole("textbox", { name: "Draft" })).toBe(input);
      expect(input.value).toBe("unsaved draft");
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5]);
    }
    expect(mounted).toHaveBeenCalledOnce();
    expect(unmounted).not.toHaveBeenCalled();
    rerender(<button>Open</button>);
    expect(document.activeElement).toBe(opener);
    expect(unmounted).toHaveBeenCalledOnce();
    unmount();
  });

  it("mounts dialogs and notifications in an already fullscreen surface", () => {
    const fullscreen = fullscreenState();
    const { rerender } = render(<section data-testid="desktop" />);
    const desktop = screen.getByTestId("desktop");
    fullscreen(desktop);
    act(() => useToasts.getState().push("Connected", "success"));
    rerender(
      <>
        <section data-testid="desktop" />
        <Dialog open title="Login" closeLabel="Close" onClose={vi.fn()}>
          <input autoFocus aria-label="Username" />
        </Dialog>
        <ToastHost />
      </>,
    );
    expect(desktop.contains(screen.getByRole("dialog"))).toBe(true);
    expect(desktop.contains(screen.getByRole("status"))).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Username" }));
  });

  it("keeps Select ownership, footer navigation and Escape ordering across fullscreen transitions", async () => {
    const fullscreen = fullscreenState();
    const close = vi.fn();
    const change = vi.fn();
    render(
      <>
        <section data-testid="desktop" />
        <Dialog
          open
          title="Settings"
          closeLabel="Close"
          onClose={close}
          footer={<button>Save</button>}
        >
          <Select
            label="Language"
            value="en"
            options={[
              { value: "en", label: "English" },
              { value: "zh", label: "Chinese" },
            ]}
            onChange={change}
            footerAction={{ label: "Add language", onSelect: vi.fn() }}
          />
        </Dialog>
      </>,
    );
    const desktop = screen.getByTestId("desktop");
    const trigger = screen.getByRole("button", { name: "Language" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    for (const host of [desktop, null]) {
      fireEvent.click(trigger);
      fireEvent.keyDown(trigger, { key: "Tab" });
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add language" }));
      fullscreen(host);
      expect((host ?? document.body).contains(trigger)).toBe(true);
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(document.activeElement).toBe(trigger);
      fireEvent.click(trigger);
      expect(screen.getByRole("listbox").parentElement?.parentElement).toBe(host ?? document.body);
      fireEvent.keyDown(trigger, { key: "Tab" });
      fireEvent.keyDown(screen.getByRole("button", { name: "Add language" }), { key: "Tab" });
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" }));
      fireEvent.click(trigger);
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(close).not.toHaveBeenCalled();
    }
    expect(change).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("preserves dialog stacking and traps focus only in the upper dialog after moving the portal", async () => {
    const fullscreen = fullscreenState();
    const lowerClose = vi.fn();
    const upperClose = vi.fn();
    function Stack({ upper }: { upper: boolean }) {
      return (
        <>
          <section data-testid="desktop" />
          <Dialog open title="Lower" closeLabel="Close lower" onClose={lowerClose}>
            <input aria-label="Lower input" />
          </Dialog>
          <Dialog open={upper} title="Upper" closeLabel="Close upper" onClose={upperClose}>
            <input aria-label="Upper input" />
          </Dialog>
        </>
      );
    }
    const { rerender } = render(<Stack upper={false} />);
    const lower = screen.getByRole("textbox", { name: "Lower input" });
    await waitFor(() => expect(document.activeElement).toBe(lower));
    rerender(<Stack upper />);
    const upper = screen.getByRole("textbox", { name: "Upper input" });
    await waitFor(() => expect(document.activeElement).toBe(upper));
    for (const host of [screen.getByTestId("desktop"), null]) {
      fullscreen(host);
      expect((host ?? document.body).contains(upper)).toBe(true);
      expect(
        Array.from(document.querySelectorAll(".td-dialog")).map((node) =>
          node.getAttribute("aria-label"),
        ),
      ).toEqual(["Lower", "Upper"]);
      expect(document.activeElement).toBe(upper);
      fireEvent.keyDown(upper, { key: "Tab" });
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close upper" }));
      act(() => upper.focus());
      fireEvent.keyDown(upper, { key: "Escape" });
      expect(lowerClose).not.toHaveBeenCalled();
    }
    expect(upperClose).toHaveBeenCalledTimes(2);
    rerender(<Stack upper={false} />);
    expect(document.activeElement).toBe(lower);
    fireEvent.keyDown(lower, { key: "Escape" });
    expect(lowerClose).toHaveBeenCalledOnce();
  });

  it("retains notification DOM, pending actions and fixed bottom-right placement while switching hosts", async () => {
    const fullscreen = fullscreenState();
    let complete!: () => void;
    const action = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    const style = document.createElement("style");
    style.textContent = readFileSync("src/components/ui/menus.css", "utf8");
    document.head.append(style);
    try {
      const { container } = render(
        <>
          <section data-testid="desktop" />
          <ToastHost />
        </>,
      );
      act(() =>
        useToasts
          .getState()
          .push("Connection failed", "error", { label: "Retry", onClick: action }),
      );
      const status = screen.getByRole("status");
      const button = screen.getByRole<HTMLButtonElement>("button", { name: "Retry" });
      fireEvent.click(button);
      expect(button.disabled).toBe(true);
      for (const host of [screen.getByTestId("desktop"), null]) {
        fullscreen(host);
        expect((host ?? document.body).contains(status)).toBe(true);
        expect(screen.getByRole("status")).toBe(status);
        expect(screen.getByRole("button", { name: "Retry" })).toBe(button);
        expect(button.disabled).toBe(true);
        const computed = getComputedStyle(status);
        expect(computed.position).toBe("fixed");
        expect(computed.right).toBe("14px");
        expect(computed.bottom).toBe("calc(var(--td-statusbar-h) + 12px)");
        expect(computed.zIndex).toBe("70");
        fireEvent.click(button);
      }
      expect(action).toHaveBeenCalledOnce();
      expect(container.querySelector(".td-toasts")).toBeNull();
      await act(async () => complete());
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      style.remove();
    }
  });

  it("cleans up a shared portal after its last consumer and survives StrictMode", () => {
    const fullscreen = fullscreenState();
    const { rerender, unmount } = render(
      <StrictMode>
        <section data-testid="desktop" />
        <Dialog open title="Edit" closeLabel="Close" onClose={vi.fn()}>
          <input aria-label="Draft" />
        </Dialog>
        <ToastHost />
      </StrictMode>,
    );
    const desktop = screen.getByTestId("desktop");
    fullscreen(desktop);
    const root = screen.getByRole("dialog").parentElement!.parentElement!;
    expect(root.parentElement).toBe(desktop);
    expect(getComputedStyle(root).display).toBe("contents");
    rerender(
      <StrictMode>
        <section data-testid="desktop" />
        <ToastHost />
      </StrictMode>,
    );
    act(() => useToasts.getState().push("Still visible", "error"));
    expect(desktop.contains(screen.getByRole("status"))).toBe(true);
    unmount();
    expect(root.isConnected).toBe(false);
    expect(() => fullscreen(null)).not.toThrow();
  });
});
