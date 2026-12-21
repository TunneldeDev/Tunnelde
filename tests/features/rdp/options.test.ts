import { describe, expect, it } from "vitest";
import {
  DEFAULT_RDP_OPTIONS,
  isRdpConnectionOptions,
  normalizeRdpOptions,
} from "@/features/rdp/options";
import { isRdpCustomSize, normalizeRdpCustomSize } from "@/features/rdp/display";

describe("RDP custom size validation", () => {
  it.each([
    [640, 480],
    [7680, 480],
    [640, 4320],
    [4096, 4096],
    [1920, 1117],
  ])("accepts native-compatible boundary %i × %i", (customWidth, customHeight) => {
    const options = { ...DEFAULT_RDP_OPTIONS, customWidth, customHeight };
    expect(isRdpCustomSize(customWidth, customHeight)).toBe(true);
    expect(isRdpConnectionOptions(options)).toBe(true);
    expect(normalizeRdpOptions({ ...options, domain: "", display: "window" })).toEqual(options);
  });

  it.each([
    [639, 480],
    [7682, 480],
    [640, 479],
    [640, 4321],
    [1921, 1080],
    [4096, 4097],
    [4098, 4096],
    [7680, 4320],
    [1600.5, 900],
    [1600, 900.5],
    [NaN, 900],
    [Infinity, 900],
  ])("rejects unsaveable pair %s × %s", (customWidth, customHeight) => {
    expect(isRdpCustomSize(customWidth, customHeight)).toBe(false);
    expect(isRdpConnectionOptions({ ...DEFAULT_RDP_OPTIONS, customWidth, customHeight })).toBe(
      false,
    );
  });

  it.each([
    [1921, 1117, 1600, 1117],
    [1920, 0, 1920, 900],
    [7680, 4320, 7680, 900],
    [undefined, 4320, 1600, 4320],
    [NaN, Infinity, 1600, 900],
  ])("safely normalizes old dimensions %s × %s", (customWidth, customHeight, width, height) => {
    expect(normalizeRdpCustomSize(customWidth, customHeight)).toEqual({ width, height });
    const preferences = {
      ...DEFAULT_RDP_OPTIONS,
      colorDepth: 16 as const,
      connectionSpeed: "lan" as const,
      clipboardSync: false,
      redirectPrinters: true,
      bitmapCache: false,
      desktopComposition: true,
      applicationShortcuts: false,
      cursorMode: "both" as const,
    };
    const restored = normalizeRdpOptions({
      ...preferences,
      domain: "",
      display: "window",
      customWidth,
      customHeight,
    });
    expect(restored).toEqual({ ...preferences, customWidth: width, customHeight: height });
    expect(isRdpConnectionOptions(restored)).toBe(true);
  });
});
