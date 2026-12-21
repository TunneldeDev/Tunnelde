export const RDP_RESOLUTIONS = [
  "1280x800",
  "1366x768",
  "1920x1080",
  "2560x1440",
  "3840x2160",
] as const;
export type RdpDisplay = "window" | "custom" | (typeof RDP_RESOLUTIONS)[number];
export type RdpDisplayMode = "window" | "preset" | "custom";

export const RDP_CUSTOM_WIDTH_RANGE = { min: 640, max: 7680 } as const;
export const RDP_CUSTOM_HEIGHT_RANGE = { min: 480, max: 4320 } as const;

export function isRdpDisplay(value: unknown): value is RdpDisplay {
  return value === "window" || value === "custom" || RDP_RESOLUTIONS.some((size) => size === value);
}

export function isRdpPreset(value: unknown): value is (typeof RDP_RESOLUTIONS)[number] {
  return RDP_RESOLUTIONS.some((size) => size === value);
}

export function rdpDisplayMode(display: RdpDisplay): RdpDisplayMode {
  if (display === "window" || display === "custom") return display;
  return "preset";
}

export function fixedDesktopSize(display: RdpDisplay, customWidth = 1600, customHeight = 900) {
  const size =
    display === "window"
      ? "1280x800"
      : display === "custom"
        ? `${customWidth}x${customHeight}`
        : display;
  const [width, height] = size.split("x").map(Number);
  return { width: width!, height: height! };
}
