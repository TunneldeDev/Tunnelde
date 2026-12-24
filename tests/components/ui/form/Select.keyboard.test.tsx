import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Select } from "@/components/ui/form/Select";
import { Dialog } from "@/components/ui/overlay/Dialog";

const options = [
  { value: "en", label: "English" },
  { value: "zh", label: "Chinese" },
];

describe("Select footer keyboard focus", () => {
  it("returns to the trigger on Shift+Tab and keeps the popup open", () => {
    render(
      <Select
        label="Language"
        value="en"
        options={options}
        onChange={vi.fn()}
        footerAction={{ label: "Add language", onSelect: vi.fn() }}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Language" });
    fireEvent.click(trigger);
    const action = screen.getByRole("button", { name: "Add language" });
    action.focus();
    fireEvent.keyDown(action, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(trigger);
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("closes on Escape and restores focus to the trigger", () => {
    render(
      <Select
        label="Language"
        value="en"
        options={options}
        onChange={vi.fn()}
        footerAction={{ label: "Add language", onSelect: vi.fn() }}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Language" });
    fireEvent.click(trigger);
    const action = screen.getByRole("button", { name: "Add language" });
    action.focus();
    fireEvent.keyDown(action, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("tabs from the footer to the next control after the trigger", () => {
    render(
      <>
        <Select
          label="Language"
          value="en"
          options={options}
          onChange={vi.fn()}
          footerAction={{ label: "Add language", onSelect: vi.fn() }}
        />
        <button>Next</button>
      </>,
    );
    const trigger = screen.getByRole("button", { name: "Language" });
    fireEvent.click(trigger);
    const action = screen.getByRole("button", { name: "Add language" });
    action.focus();
    fireEvent.keyDown(action, { key: "Tab" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next" }));
  });

  it("focuses the trigger before a footer action opens a Dialog", () => {
    function Example() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Select
            label="Language"
            value="en"
            options={options}
            onChange={vi.fn()}
            footerAction={{ label: "Open dialog", onSelect: () => setOpen(true) }}
          />
          <Dialog open={open} title="Editor" closeLabel="Close" onClose={() => setOpen(false)}>
            <button>Action</button>
          </Dialog>
        </>
      );
    }
    render(<Example />);
    const trigger = screen.getByRole("button", { name: "Language" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(trigger);
  });
});
