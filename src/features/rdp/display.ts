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
export const RDP_MAX_FRAME_PIXELS = 16 * 1024 * 1024;
export const RDP_DEFAULT_CUSTOM_SIZE = { width: 1600, height: 900 } as const;

export function isRdpCustomWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= RDP_CUSTOM_WIDTH_RANGE.min &&
    value <= RDP_CUSTOM_WIDTH_RANGE.max &&
    value % 2 === 0
  );
}

export function isRdpCustomHeight(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= RDP_CUSTOM_HEIGHT_RANGE.min &&
    value <= RDP_CUSTOM_HEIGHT_RANGE.max
  );
}

export function isRdpCustomSize(width: unknown, height: unknown): boolean {
  return (
    isRdpCustomWidth(width) && isRdpCustomHeight(height) && width * height <= RDP_MAX_FRAME_PIXELS
  );
}

export function normalizeRdpCustomSize(width: unknown, height: unknown) {
  const nextWidth = isRdpCustomWidth(width) ? width : RDP_DEFAULT_CUSTOM_SIZE.width;
  const nextHeight = isRdpCustomHeight(height) ? height : RDP_DEFAULT_CUSTOM_SIZE.height;
  return {
    width: nextWidth,
    // Retain a valid width when the pair exceeds the native frame budget.
    height: isRdpCustomSize(nextWidth, nextHeight) ? nextHeight : RDP_DEFAULT_CUSTOM_SIZE.height,
  };
}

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
