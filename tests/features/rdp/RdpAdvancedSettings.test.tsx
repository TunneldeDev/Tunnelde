import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RdpAdvancedSettings } from "@/features/rdp/RdpAdvancedSettings";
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
    render(<RdpAdvancedSettings value={options} onChange={onChange} />);
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    expect(
      (screen.getByRole("radio", { name: "Show remote cursor" }) as HTMLInputElement).checked,
    ).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Show both cursors" }));
    expect(onChange).toHaveBeenCalledWith({ ...options, cursorMode: "both" });
  });
});
