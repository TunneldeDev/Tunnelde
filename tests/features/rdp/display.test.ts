import { describe, expect, it } from "vitest";
import {
  fixedDesktopSize,
  isRdpDisplay,
  isRdpPreset,
  rdpDisplayMode,
} from "@/features/rdp/display";

describe("RDP display modes", () => {
  it("keeps the persisted display values compatible while exposing their UI mode", () => {
    expect(isRdpDisplay("window")).toBe(true);
    expect(isRdpDisplay("custom")).toBe(true);
    expect(isRdpDisplay("1920x1080")).toBe(true);
    expect(isRdpPreset("1920x1080")).toBe(true);
    expect(isRdpPreset("window")).toBe(false);
    expect(rdpDisplayMode("window")).toBe("window");
    expect(rdpDisplayMode("custom")).toBe("custom");
    expect(rdpDisplayMode("1920x1080")).toBe("preset");
  });

  it("resolves each selectable mode to the dimensions sent through the existing API", () => {
    expect(fixedDesktopSize("window")).toEqual({ width: 1280, height: 800 });
    expect(fixedDesktopSize("1920x1080")).toEqual({ width: 1920, height: 1080 });
    expect(fixedDesktopSize("custom", 1728, 1117)).toEqual({ width: 1728, height: 1117 });
  });
});
