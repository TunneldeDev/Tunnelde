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
    function Harness() {
      const [display, setDisplay] = useState<RdpDisplay>("window");
      const [value, setValue] = useState(options);
      return (
        <RdpAdvancedSettings
          value={value}
          onChange={setValue}
          display={display}
          onDisplayChange={setDisplay}
        />
      );
    }

    render(<Harness />);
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
});
