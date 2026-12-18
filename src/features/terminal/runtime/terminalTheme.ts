import type { ITheme } from "@xterm/xterm";

import type { ResolvedTheme } from "@/lib/prefs/appearance";
import type { ColorOverrides } from "@/lib/api/types";
import { deriveRegionPalette, effectiveColors } from "@/lib/prefs/colors";
import { normalizeHex } from "@/lib/prefs/colorMath";

const DARK: ITheme = {
  background: "#080c14",
  foreground: "#dde5ed",
  cursor: "#9fb5cc",
  cursorAccent: "#080c14",
  selectionBackground: "rgba(159, 181, 204, 0.3)",
  black: "#10151c",
  red: "#ff5d6c",
  green: "#3ddc97",
  yellow: "#f2b84b",
  blue: "#8ba3bd",
  magenta: "#bd94a1",
  cyan: "#a6bdcf",
  white: "#dde5ed",
  brightBlack: "#7f8c99",
  brightRed: "#ff7d89",
  brightGreen: "#5ce8ac",
  brightYellow: "#ffcf70",
  brightBlue: "#a4bad1",
  brightMagenta: "#d1adb6",
  brightCyan: "#c0d0dc",
  brightWhite: "#ffffff",
};

const LIGHT: ITheme = {
  background: "#f3f6f8",
  foreground: "#1c2732",
  cursor: "#526a81",
  cursorAccent: "#f3f6f8",
  selectionBackground: "rgba(82, 106, 129, 0.24)",
  black: "#1c2732",
  red: "#c92a3a",
  green: "#176a48",
  yellow: "#93610d",
  blue: "#526a81",
  magenta: "#826579",
  cyan: "#256c75",
  white: "#dce3e9",
  brightBlack: "#647380",
  brightRed: "#bd3a4a",
  brightGreen: "#1c8159",
  brightYellow: "#79500b",
  brightBlue: "#435a70",
  brightMagenta: "#705565",
  brightCyan: "#165d67",
  brightWhite: "#ffffff",
};

export function terminalTheme(theme: ResolvedTheme, colors: ColorOverrides = {}): ITheme {
  const custom = effectiveColors(colors);
  const base = theme === "light" ? LIGHT : DARK;
  const background = normalizeHex(custom.terminalBackground ?? "");
  const palette = background ? deriveRegionPalette(background) : null;
  const foreground =
    normalizeHex(custom.terminalForeground ?? "") ?? palette?.text ?? base.foreground;
  const cursor = normalizeHex(custom.terminalCursor ?? "") ?? palette?.text ?? base.cursor;
  return {
    ...base,
    background: background ?? base.background,
    foreground,
    selectionBackground: foreground,
    selectionInactiveBackground: foreground,
    selectionForeground: background ?? base.background,
    cursor,
    cursorAccent: background ?? base.cursorAccent,
  };
}
