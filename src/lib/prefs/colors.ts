import type { ColorOverrides, ColorRegion, Settings } from "@/lib/api/types";
import { hexToRgb, normalizeHex, rgbToHex } from "./colorMath";

export const COLOR_GROUPS = {
  workbench: [
    "background",
    "activityBar",
    "sidebar",
    "titleBar",
    "tabBar",
    "editor",
    "panel",
    "statusBar",
  ],
  terminal: ["terminalBackground", "terminalForeground", "terminalCursor"],
  status: ["updateAvailable", "info", "success", "warning", "error"],
  controls: [
    "text",
    "muted",
    "faint",
    "border",
    "borderStrong",
    "elevated",
    "raised",
    "hover",
    "active",
  ],
} as const satisfies Record<string, readonly ColorRegion[]>;
export const COLOR_REGIONS = Object.values(COLOR_GROUPS).flat();
export const COLOR_PREVIEW_EVENT = "tunnelde:color-preview";
const variables: Record<ColorRegion, string> = {
  background: "--td-color-background",
  activityBar: "--td-color-activity-bar",
  sidebar: "--td-color-sidebar",
  titleBar: "--td-color-title-bar",
  tabBar: "--td-color-tab-bar",
  editor: "--td-color-editor",
  panel: "--td-color-panel",
  statusBar: "--td-color-status-bar",
  terminalBackground: "--td-color-terminal-background",
  terminalForeground: "--td-color-terminal-foreground",
  terminalCursor: "--td-color-terminal-cursor",
  updateAvailable: "--td-update-available",
  info: "--td-cyan",
  success: "--td-green",
  warning: "--td-orange",
  error: "--td-red",
  text: "--td-text",
  muted: "--td-muted",
  faint: "--td-faint",
  border: "--td-border",
  borderStrong: "--td-border-strong",
  elevated: "--td-elevated",
  raised: "--td-raised",
  hover: "--td-hover",
  active: "--td-active",
};

const regionSelectors: Partial<Record<ColorRegion, string>> = {
  background: ".workspace, .pane__body, .page, .sftp-pane",
  activityBar: ".activitybar",
  sidebar: ".sidebar-view, .sidebar, .trusted-hosts-sidebar, .plugins-sidebar",
  titleBar: ".window-titlebar, .terminal-head, .editor-head",
  tabBar: ".pane__tabs",
  editor: ".editor-page, .editor-body",
  panel: ".panel",
  statusBar: ".statusbar",
};

function mix(first: string, second: string, amount: number): string {
  const a = hexToRgb(first),
    b = hexToRgb(second);
  return rgbToHex({
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
  });
}

function luminance(value: string): number {
  const { r, g, b } = hexToRgb(value);
  const linear = (channel: number) => {
    const v = channel / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return linear(r) * 0.2126 + linear(g) * 0.7152 + linear(b) * 0.0722;
}

export function contrastRatio(first: string, second: string): number {
  const a = luminance(first),
    b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function foreground(fill: string) {
  return contrastRatio(fill, "#000000") >= contrastRatio(fill, "#ffffff") ? "#000000" : "#ffffff";
}

function readableTone(source: string, target: string, surfaces: string[], ratio: number): string {
  for (let step = 0; step <= 100; step++) {
    const candidate = mix(source, target, step / 100);
    if (surfaces.every((surface) => contrastRatio(candidate, surface) >= ratio)) return candidate;
  }
  return target;
}

/** Derive a coherent surface palette without changing the global light/dark theme. */
export function deriveRegionPalette(background: string, accent = "#9fb5cc") {
  const bg = normalizeHex(background) ?? "#080c14";
  const endpoint = foreground(bg);
  const blackText = endpoint === "#000000";
  const preferred = blackText ? "#1c2732" : "#dde5ed";
  const text = contrastRatio(bg, preferred) >= 7 ? preferred : endpoint;
  const opposite = blackText ? "#ffffff" : "#000000";
  const surface = (amount: number) => {
    const candidate = mix(bg, text, amount);
    return contrastRatio(candidate, text) >= 4.5 ? candidate : mix(bg, opposite, amount);
  };
  const hover = surface(0.045),
    active = surface(0.08),
    elevated = surface(0.035),
    raised = surface(0.06);
  const surfaces = [bg, hover, active, elevated, raised];
  const readableAccent = readableTone(normalizeHex(accent) ?? "#9fb5cc", text, surfaces, 4.5);
  const accentStrong = mix(readableAccent, text, 0.12);
  const accentForeground = foreground(readableAccent);
  return {
    scheme: blackText ? "light" : "dark",
    bg,
    panel: bg,
    text,
    muted: readableTone(mix(bg, text, 0.7), text, surfaces, 4.5),
    faint: readableTone(mix(bg, text, 0.5), text, surfaces, 3),
    border: mix(bg, text, 0.18),
    borderStrong: mix(bg, text, 0.3),
    hover,
    active,
    elevated,
    raised,
    accent: readableAccent,
    accentStrong,
    accentSoft: active,
    accentForeground,
    focus: `0 0 0 2px ${readableAccent}`,
  };
}

const paletteVariables: Record<keyof ReturnType<typeof deriveRegionPalette>, string> = {
  scheme: "--td-scheme",
  bg: "--td-bg",
  panel: "--td-panel",
  text: variables.text,
  muted: variables.muted,
  faint: variables.faint,
  border: variables.border,
  borderStrong: variables.borderStrong,
  hover: variables.hover,
  active: variables.active,
  elevated: variables.elevated,
  raised: variables.raised,
  accent: "--td-accent",
  accentStrong: "--td-accent-strong",
  accentSoft: "--td-accent-soft",
  accentForeground: "--td-accent-foreground",
  focus: "--td-focus",
};

function paletteDeclarations(palette: ReturnType<typeof deriveRegionPalette>): string {
  return Object.entries(palette)
    .map(([key, value]) => `${paletteVariables[key as keyof typeof palette]}:${value};`)
    .join("");
}
type ColorPreferences = Pick<Settings, "accent" | "colors">;
type ColorPreview = { accent?: string; colors?: ColorOverrides };
let saved: ColorPreferences = { accent: "blue", colors: {} };
let preview: ColorPreview | null = null;
let light = false;

/** Values shown when a color is inherited, including the current theme pack's background. */
export function inheritedColors(
  theme: "light" | "dark",
  { accent, colors }: ColorPreferences = { accent: "blue", colors: {} },
): Record<ColorRegion, string> {
  const isLight = theme === "light";
  const bg = isLight ? "#f3f6f8" : "#080c14";
  const panel = isLight ? "#ffffff" : "#10151c";
  const ink = isLight ? "#1c2732" : "#dde5ed";
  const overlay = isLight ? "#0f172a" : "#ffffff";
  const base = normalizeHex(colors.background ?? "");
  const palette = base ? deriveRegionPalette(base) : null;
  const terminal = normalizeHex(colors.terminalBackground ?? "");
  const terminalText = terminal && deriveRegionPalette(terminal).text;
  return {
    background: bg,
    activityBar: base ?? bg,
    sidebar: base ?? panel,
    titleBar: base ?? panel,
    tabBar: base ?? panel,
    editor: base ?? bg,
    panel: base ?? panel,
    statusBar: base ?? panel,
    terminalBackground: bg,
    terminalForeground: terminalText ?? ink,
    terminalCursor: terminalText ?? resolveAccent("blue", theme),
    updateAvailable: resolveAccent(accent, theme),
    info: isLight ? "#526a81" : "#a6bdcf",
    success: isLight ? "#12764a" : "#3ddc97",
    warning: isLight ? "#966000" : "#f2b84b",
    error: isLight ? "#c42d42" : "#ff5d6c",
    text: palette?.text ?? ink,
    muted: palette?.muted ?? (isLight ? "#566572" : "#9eabb8"),
    faint: palette?.faint ?? (isLight ? "#647380" : "#7f8c99"),
    border: palette?.border ?? (isLight ? "#dce3e9" : "#28323f"),
    borderStrong: palette?.borderStrong ?? (isLight ? "#bdc9d4" : "#394553"),
    elevated: palette?.elevated ?? (isLight ? "#ffffff" : "#171e27"),
    raised: palette?.raised ?? (isLight ? "#e9eef2" : "#202832"),
    hover: palette?.hover ?? mix(bg, overlay, 0.045),
    active: palette?.active ?? mix(bg, overlay, 0.08),
  };
}

export function defaultRegionColor(region: ColorRegion, theme: "light" | "dark"): string {
  return inheritedColors(theme)[region];
}
export function resolveAccent(value: string, theme: "light" | "dark"): string {
  const defaultAccent = theme === "light" ? "#526a81" : "#9fb5cc";
  const preset: Record<string, string> = {
    blue: defaultAccent,
    cyan: "#17b6d2",
    green: "#2fbd7f",
    orange: "#d99a2b",
    violet: "#7b6bf0",
  };
  return normalizeHex(value) ?? (Object.hasOwn(preset, value) ? preset[value]! : defaultAccent);
}
export function effectiveColors(colors: ColorOverrides = {}): ColorOverrides {
  return { ...colors, ...preview?.colors };
}
function renderColors() {
  const root = document.documentElement;
  const colors = effectiveColors(saved.colors);
  const declarations: string[] = [];
  const rules: string[] = [];
  const accent = preview?.accent ?? saved.accent;
  const resolvedAccent = resolveAccent(accent, light ? "light" : "dark");
  // A user or theme pack can opt out of individual derived colors. Apply the
  // same overrides in nested palettes, where root tokens would be shadowed.
  const controls: Partial<ReturnType<typeof deriveRegionPalette>> = {};
  for (const key of COLOR_GROUPS.controls) {
    const value = normalizeHex(colors[key] ?? "");
    if (value) controls[key] = value;
  }
  const addRegion = (selector: string, value: string) => {
    const palette = { ...deriveRegionPalette(value, resolvedAccent), ...controls };
    rules.push(`:where(${selector}){${paletteDeclarations(palette)}}`);
  };
  // Portals, dialogs, inputs and nested region resets all inherit this palette.
  // A background override defines the whole workbench baseline, not just pages.
  const background = normalizeHex(colors.background ?? "");
  if (background) {
    declarations.push(paletteDeclarations(deriveRegionPalette(background, resolvedAccent)));
  }
  for (const region of COLOR_REGIONS) {
    const value = colors[region];
    root.style.removeProperty(variables[region]);
    const normalized = value ? normalizeHex(value) : null;
    if (normalized) {
      declarations.push(`${variables[region]}:${normalized};`);
      const selector = regionSelectors[region];
      if (selector) addRegion(selector, normalized);
      if (
        region === "error" ||
        region === "warning" ||
        region === "success" ||
        region === "updateAvailable"
      )
        declarations.push(`${variables[region]}-foreground:${foreground(normalized)};`);
    }
  }
  const activeTab = normalizeHex(colors.tabBar ?? "") ?? normalizeHex(colors.background ?? "");
  if (activeTab) {
    const background = colors.tabBar
      ? (controls.raised ?? deriveRegionPalette(activeTab).raised)
      : activeTab;
    declarations.push(`--td-color-active-tab:${background};`);
    addRegion(".td-tab.is-active", background);
  }
  root.dataset.accent = accent;
  for (const key of [
    "--td-accent",
    "--td-accent-strong",
    "--td-accent-soft",
    "--td-accent-foreground",
    "--td-focus",
  ])
    root.style.removeProperty(key);
  const hex = normalizeHex(accent);
  if (hex) {
    const rgb = hexToRgb(hex);
    const ink = foreground(hex);
    const strong = mix(hex, ink === "#000000" ? "#ffffff" : "#000000", 0.15);
    declarations.push(
      `--td-accent:${hex};`,
      `--td-accent-strong:${strong};`,
      `--td-accent-soft:rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.16);`,
      `--td-accent-foreground:${ink};`,
      `--td-focus:0 0 0 2px rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.45);`,
    );
  }
  // A derived region accent is optimized for text. A filled notification
  // needs the original swatch and its own contrasting text instead.
  if (background && !hex && !normalizeHex(colors.updateAvailable ?? "")) {
    declarations.push(
      `--td-update-available:${resolvedAccent};`,
      `--td-update-available-foreground:${foreground(resolvedAccent)};`,
    );
  }
  // Generated settings use the regular cascade; user CSS remains last and needs no !important.
  let style = document.getElementById("td-color-preferences") as HTMLStyleElement | null;
  if (!declarations.length && !rules.length) {
    style?.remove();
    return;
  }
  if (!style) {
    style = document.createElement("style");
    style.id = "td-color-preferences";
  }
  const css = `:root{${declarations.join("")}}\n${rules.join("\n")}`;
  if (style.textContent !== css) style.textContent = css;
  const user = document.getElementById("td-user-css");
  if (
    !style.isConnected ||
    (user && !(style.compareDocumentPosition(user) & Node.DOCUMENT_POSITION_FOLLOWING))
  )
    document.head.insertBefore(style, user);
}
export function applyColorPreferences(preferences: ColorPreferences, theme: "light" | "dark") {
  saved = preferences;
  light = theme === "light";
  renderColors();
}
/** Ephemeral preview never enters settings, persistence, or session state. */
export function previewColors(next: ColorPreview | null) {
  preview = next;
  renderColors();
  window.dispatchEvent(new Event(COLOR_PREVIEW_EVENT));
}
