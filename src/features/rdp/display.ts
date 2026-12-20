export const RDP_RESOLUTIONS = [
  "1280x800",
  "1366x768",
  "1920x1080",
  "2560x1440",
  "3840x2160",
] as const;
export type RdpDisplay = "window" | (typeof RDP_RESOLUTIONS)[number];

export function isRdpDisplay(value: unknown): value is RdpDisplay {
  return value === "window" || RDP_RESOLUTIONS.some((size) => size === value);
}

export function fixedDesktopSize(display: RdpDisplay) {
  const [width, height] = (display === "window" ? "1280x800" : display).split("x").map(Number);
  return { width: width!, height: height! };
}
