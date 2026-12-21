import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { RdpAdvancedSettings } from "@/features/rdp/RdpAdvancedSettings";
import type { RdpDisplay } from "@/features/rdp/display";
import type { RdpConnectionOptions } from "@/features/rdp/options";
import "@/i18n/i18n";

const options: RdpConnectionOptions = {
  colorDepth: 32,
  redirectPrinters: false,
  clipboardSync: true,
  connectionSpeed: "broadband",
  bitmapCache: true,
  desktopComposition: false,
  customWidth: 1600,
  customHeight: 900,
  applicationShortcuts: true,
  cursorMode: "remote",
};

function Harness({
  initialDisplay = "custom",
  initialOptions = options,
  onChange = () => {},
}: {
  initialDisplay?: RdpDisplay;
  initialOptions?: RdpConnectionOptions;
  onChange?: (value: RdpConnectionOptions) => void;
}) {
  const [display, setDisplay] = useState(initialDisplay);
  const [value, setValue] = useState(initialOptions);
  return (
    <RdpAdvancedSettings
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
      display={display}
      onDisplayChange={setDisplay}
    />
  );
}

function openCustomSettings(initialOptions = options) {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} initialOptions={initialOptions} />);
  fireEvent.click(screen.getByText("Advanced RDP settings"));
  return onChange;
}

describe("RDP advanced settings", () => {
  it("offers and persists the three cursor display modes", () => {
    const onChange = vi.fn();
    render(
      <RdpAdvancedSettings
        value={options}
        onChange={onChange}
        display="window"
        onDisplayChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    expect(
      (screen.getByRole("radio", { name: "Show remote cursor" }) as HTMLInputElement).checked,
    ).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Show both cursors" }));
    expect(onChange).toHaveBeenCalledWith({ ...options, cursorMode: "both" });
  });

  it("makes window-following, presets, and custom dimensions separate choices", () => {
    render(<Harness initialDisplay="window" />);
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    expect(screen.getByRole("radio", { name: "Follow window" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.queryByLabelText("Custom width")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Preset resolution" }));
    expect(screen.getByRole("button", { name: "Preset resolution" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preset resolution" }));
    fireEvent.click(screen.getByRole("option", { name: "1920 × 1080" }));
    expect(
      screen.getByRole("radio", { name: "Preset resolution" }).getAttribute("aria-checked"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: "Custom resolution" }));
    expect(screen.getByLabelText("Custom width")).toHaveProperty("value", "1600");
    expect(screen.getByLabelText("Custom height")).toHaveProperty("value", "900");
    fireEvent.change(screen.getByLabelText("Custom width"), { target: { value: "2560" } });
    expect(screen.getByLabelText("Custom width")).toHaveProperty("value", "2560");

    fireEvent.click(screen.getByRole("radio", { name: "Follow window" }));
    expect(screen.getByRole("radio", { name: "Follow window" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.queryByLabelText("Custom width")).toBeNull();
  });

  it("keeps custom dimensions editable until a valid blur commit", () => {
    const onChange = openCustomSettings();
    const width = screen.getByLabelText("Custom width");

    fireEvent.change(width, { target: { value: "1" } });
    fireEvent.change(width, { target: { value: "19" } });
    expect(width).toHaveProperty("value", "19");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.blur(width);
    expect(width).toHaveProperty("value", "1600");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(width, { target: { value: "" } });
    expect(width).toHaveProperty("value", "");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(width, { target: { value: "1920" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(width);
    expect(onChange).toHaveBeenCalledWith({ ...options, customWidth: 1920 });
  });

  describe.each([
    { label: "Custom width", key: "customWidth", value: 1920, min: 640, max: 7680 },
    { label: "Custom height", key: "customHeight", value: 1080, min: 480, max: 4320 },
  ] as const)("$label", ({ label, key, value, min, max }) => {
    it("rejects invalid drafts and leaves unchanged values unsaved", () => {
      const onChange = openCustomSettings();
      const input = screen.getByLabelText(label);
      for (const draft of ["", "0", String(min - 1), String(max + 1), "1000.5", "-1000"]) {
        fireEvent.change(input, { target: { value: draft } });
        fireEvent.keyDown(input, { key: "Enter" });
        fireEvent.blur(input);
        expect(input).toHaveProperty("value", String(options[key]));
        expect(onChange).not.toHaveBeenCalled();
      }
      fireEvent.change(input, { target: { value: String(options[key]) } });
      fireEvent.blur(input);
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("leaves IME Enter untouched and notifies once after ordinary Enter then blur", () => {
      const onChange = openCustomSettings();
      const input = screen.getByLabelText(label);
      fireEvent.change(input, { target: { value: String(value) } });
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        expect(fireEvent.keyDown(input, { key: "Enter", ...ime })).toBe(true);
        expect(onChange).not.toHaveBeenCalled();
        expect(input).toHaveProperty("value", String(value));
      }
      expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
      fireEvent.blur(input);
      expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...options, [key]: value });
    });

    it("releases unfinished drafts when switching display modes", () => {
      const onChange = openCustomSettings();
      fireEvent.change(screen.getByLabelText(label), { target: { value: "1" } });
      fireEvent.click(screen.getByRole("radio", { name: "Follow window" }));
      fireEvent.click(screen.getByRole("radio", { name: "Custom resolution" }));
      expect(screen.getByLabelText(label)).toHaveProperty("value", String(options[key]));
      fireEvent.blur(screen.getByLabelText(label));
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  it.each(["blur", "Enter"])("rejects odd widths and oversized pairs on %s", (finish) => {
    const value = { ...options, customWidth: 4096, customHeight: 4096 };
    const onChange = openCustomSettings(value);
    const width = screen.getByLabelText("Custom width");
    const height = screen.getByLabelText("Custom height");
    expect(width).toHaveProperty("step", "2");
    expect(height).toHaveProperty("step", "1");
    for (const [input, draft, saved] of [
      [width, "1921", "4096"],
      [width, "4098", "4096"],
      [height, "4097", "4096"],
    ] as const) {
      fireEvent.change(input, { target: { value: draft } });
      if (finish === "blur") fireEvent.blur(input);
      else fireEvent.keyDown(input, { key: "Enter" });
      expect(input).toHaveProperty("value", saved);
      expect(onChange).not.toHaveBeenCalled();
    }
  });

  it.each(["blur", "Enter"])("accepts odd heights at a valid size on %s", (finish) => {
    const onChange = openCustomSettings();
    const height = screen.getByLabelText("Custom height");
    fireEvent.change(height, { target: { value: "1117" } });
    if (finish === "blur") fireEvent.blur(height);
    else fireEvent.keyDown(height, { key: "Enter" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...options, customHeight: 1117 });
  });

  it.each([
    { customWidth: 7680, customHeight: 900, label: "Custom height", draft: "4320", saved: "900" },
    { customWidth: 1600, customHeight: 4320, label: "Custom width", draft: "7680", saved: "1600" },
  ])("keeps 7680 × 4320 out of the saved options when editing $label", (edit) => {
    const onChange = openCustomSettings({
      ...options,
      customWidth: edit.customWidth,
      customHeight: edit.customHeight,
    });
    const input = screen.getByLabelText(edit.label);
    fireEvent.change(input, { target: { value: edit.draft } });
    fireEvent.blur(input);
    expect(input).toHaveProperty("value", edit.saved);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("accepts the exact native frame budget", () => {
    const value = { ...options, customWidth: 4094, customHeight: 4096 };
    const onChange = openCustomSettings(value);
    const width = screen.getByLabelText("Custom width");
    fireEvent.change(width, { target: { value: "4096" } });
    fireEvent.keyDown(width, { key: "Enter" });
    fireEvent.blur(width);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...value, customWidth: 4096 });
  });
});
