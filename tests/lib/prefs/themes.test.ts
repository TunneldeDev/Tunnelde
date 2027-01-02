import { describe, expect, it } from "vitest";
import type { PluginTheme } from "@/lib/api/types";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { COLOR_GROUPS } from "@/lib/prefs/colors";
import { BUILTIN_THEMES, isThemeActive, themePatch, themeSwatches } from "@/lib/prefs/themes";

const defaults = createDefaultSettings("windows");
const plugin: PluginTheme = {
  id: "moon",
  name: "Moon",
  appearance: "dark",
  colors: { sidebar: "#112233" },
};

describe("theme snapshots", () => {
  it("provides seven distinct complete choices, with system inheriting platform defaults", () => {
    expect(BUILTIN_THEMES).toHaveLength(7);
    expect(themePatch(BUILTIN_THEMES[0]!)).toEqual({ theme: "system", accent: "blue", colors: {} });
    for (const preset of BUILTIN_THEMES) {
      const saved = { ...defaults, ...themePatch(preset) };
      expect(BUILTIN_THEMES.filter((other) => isThemeActive(other, saved))).toEqual([preset]);
      if (!["system", "light", "dark"].includes(preset.id))
        expect(Object.keys(preset.colors).sort()).toEqual(
          [...COLOR_GROUPS.workbench, ...COLOR_GROUPS.terminal].sort(),
        );
    }
  });

  it("replaces previous overrides and clones the plugin map", () => {
    const patch = themePatch(plugin);
    expect(patch).toEqual({ theme: "dark", accent: "blue", colors: { sidebar: "#112233" } });
    patch.colors.sidebar = "#ffffff";
    expect(plugin.colors.sidebar).toBe("#112233");
  });

  it("matches an exact snapshot independently of object key order", () => {
    const preset = { ...plugin, colors: { sidebar: "#112233", editor: "#223344" } };
    const settings = {
      ...defaults,
      ...themePatch(preset),
      colors: { editor: "#223344", sidebar: "#112233" },
    };
    expect(isThemeActive(preset, settings)).toBe(true);
    expect(
      isThemeActive(preset, { ...settings, colors: { ...settings.colors, panel: "#223344" } }),
    ).toBe(false);
    expect(isThemeActive(preset, { ...settings, accent: "cyan" })).toBe(false);
    expect(isThemeActive(preset, { ...settings, theme: "system" })).toBe(false);
    expect(isThemeActive(preset, { ...settings, colors: { sidebar: "#112233" } })).toBe(false);
  });

  it("keeps an applied theme selected after settings normalize uppercase hex colors", () => {
    const contrast: PluginTheme = {
      id: "cobalt-contrast",
      name: "Cobalt Contrast",
      appearance: "dark",
      accent: "#A8CDFF",
      colors: {
        background: "#060A11",
        sidebar: "#0C1320",
        terminalCursor: "#FFD477",
      },
    };
    const persisted = {
      ...defaults,
      ...themePatch(contrast),
      colors: {
        background: "#060a11",
        sidebar: "#0c1320",
        terminalCursor: "#ffd477",
      },
    };
    expect(isThemeActive(contrast, persisted)).toBe(true);
    expect(
      isThemeActive(contrast, {
        ...persisted,
        colors: { ...persisted.colors, terminalCursor: "#ffd478" },
      }),
    ).toBe(false);
  });

  it("uses resolved system defaults and safe normalized preview colors", () => {
    expect(themeSwatches(BUILTIN_THEMES[0]!, "light")).toEqual([
      "#f3f6f8",
      "#ffffff",
      "#f3f6f8",
      "#526a81",
    ]);
    expect(
      themeSwatches({ ...plugin, accent: "constructor", colors: { background: "#1F1F1F" } }),
    ).toEqual(["#1f1f1f", "#1f1f1f", "#1f1f1f", "#9fb5cc"]);
    const swatches = themeSwatches({
      ...plugin,
      colors: { background: "url(unsafe)", sidebar: "#ABC" },
    });
    expect(swatches[0]).toBe("#080c14");
    expect(swatches[1]).toBe("#aabbcc");
    expect(swatches.every((color) => /^#[\da-f]{6}$/.test(color))).toBe(true);
  });
});
