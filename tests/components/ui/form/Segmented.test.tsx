import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Segmented } from "@/components/ui/form/Segmented";

const options = [
  { value: "ssh", label: "SSH" },
  { value: "rdp", label: "RDP" },
  { value: "vnc", label: "VNC" },
];

describe("Segmented radio keyboard behavior", () => {
  it("keeps one tab stop on the controlled selection without moving focus on external updates", () => {
    const onChange = vi.fn();
    const view = render(
      <Segmented label="Protocol" value="rdp" options={options} onChange={onChange} />,
    );
    const radios = screen.getAllByRole<HTMLButtonElement>("radio");
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1]);
    radios[1]!.focus();
    view.rerender(<Segmented label="Protocol" value="vnc" options={options} onChange={onChange} />);
    expect(screen.getAllByRole("radio")).toEqual(radios);
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, -1, 0]);
    expect(document.activeElement).toBe(radios[1]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ["SSH", "ArrowRight", "RDP"],
    ["VNC", "ArrowDown", "SSH"],
    ["SSH", "ArrowLeft", "VNC"],
    ["VNC", "ArrowUp", "RDP"],
  ])("moves focus and selects from %s with %s", (from, key, to) => {
    const onChange = vi.fn();
    render(
      <Segmented
        label="Protocol"
        value={from.toLowerCase()}
        options={options}
        onChange={onChange}
      />,
    );
    const current = screen.getByRole("radio", { name: from });
    current.focus();
    expect(fireEvent.keyDown(current, { key })).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: to }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(to.toLowerCase());
  });

  it.each([
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
    { isComposing: true },
    { keyCode: 229 },
  ])("leaves modifier chords and IME key events alone %j", (init) => {
    const onChange = vi.fn();
    render(<Segmented label="Protocol" value="rdp" options={options} onChange={onChange} />);
    const current = screen.getByRole("radio", { name: "RDP" });
    current.focus();
    for (const key of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) {
      expect(fireEvent.keyDown(current, { key, ...init })).toBe(true);
      expect(document.activeElement).toBe(current);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores arrows throughout composition and resumes after composition ends", () => {
    const onChange = vi.fn();
    render(<Segmented label="Protocol" value="rdp" options={options} onChange={onChange} />);
    const current = screen.getByRole("radio", { name: "RDP" });
    current.focus();
    fireEvent.compositionStart(current);
    expect(fireEvent.keyDown(current, { key: "ArrowRight" })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(current);
    fireEvent.compositionEnd(current);
    expect(fireEvent.keyDown(current, { key: "ArrowRight" })).toBe(false);
    expect(onChange).toHaveBeenCalledExactlyOnceWith("vnc");
  });

  it("does not handle navigation in a disabled fieldset", () => {
    const onChange = vi.fn();
    render(
      <fieldset disabled>
        <Segmented label="Protocol" value="rdp" options={options} onChange={onChange} />
      </fieldset>,
    );
    const current = screen.getByRole("radio", { name: "RDP" });
    expect(current.matches(":disabled")).toBe(true);
    expect(fireEvent.keyDown(current, { key: "ArrowRight" })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("preserves the enabled first legend exception inside a disabled fieldset", () => {
    const onChange = vi.fn();
    render(
      <fieldset disabled>
        <legend>
          <Segmented label="Protocol" value="rdp" options={options} onChange={onChange} />
        </legend>
      </fieldset>,
    );
    const current = screen.getByRole("radio", { name: "RDP" });
    expect(current.matches(":disabled")).toBe(false);
    current.focus();
    fireEvent.keyDown(current, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith("vnc");
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "VNC" }));
  });

  it("clears composition on blur so it cannot block later navigation", () => {
    const onChange = vi.fn();
    render(<Segmented label="Protocol" value="rdp" options={options} onChange={onChange} />);
    const current = screen.getByRole("radio", { name: "RDP" });
    fireEvent.compositionStart(current);
    fireEvent.blur(current);
    fireEvent.keyDown(current, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith("vnc");
  });

  it("honors navigation already prevented by an owning form", () => {
    const onChange = vi.fn();
    render(
      <form onKeyDownCapture={(event) => event.preventDefault()}>
        <Segmented label="Protocol" value="rdp" options={options} onChange={onChange} />
      </form>,
    );
    const current = screen.getByRole("radio", { name: "RDP" });
    current.focus();
    fireEvent.keyDown(current, { key: "ArrowRight" });
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(current);
  });

  it("leaves Tab, Space and Enter to the browser and preserves click callbacks", () => {
    const onChange = vi.fn();
    render(<Segmented label="Protocol" value="rdp" options={options} onChange={onChange} />);
    const current = screen.getByRole("radio", { name: "RDP" });
    for (const key of ["Tab", " ", "Enter", "Escape"]) {
      expect(fireEvent.keyDown(current, { key })).toBe(true);
    }
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(current);
    fireEvent.click(screen.getByRole("radio", { name: "SSH" }));
    expect(onChange.mock.calls).toEqual([["rdp"], ["ssh"]]);
    expect(current).toHaveProperty("type", "button");
  });

  it("provides an entry when the controlled value is absent and handles a single option", () => {
    const onChange = vi.fn();
    const view = render(
      <Segmented label="Protocol" value="missing" options={options} onChange={onChange} />,
    );
    expect(screen.getAllByRole<HTMLButtonElement>("radio").map((radio) => radio.tabIndex)).toEqual([
      0, -1, -1,
    ]);
    view.rerender(
      <Segmented label="Protocol" value="ssh" options={options.slice(0, 1)} onChange={onChange} />,
    );
    const current = screen.getByRole("radio");
    current.focus();
    fireEvent.keyDown(current, { key: "ArrowRight" });
    expect(document.activeElement).toBe(current);
    expect(onChange).not.toHaveBeenCalled();
    view.rerender(<Segmented label="Protocol" value="ssh" options={[]} onChange={onChange} />);
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
