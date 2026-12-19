import { ensureFont, firstFontFamily, FONT_READY_EVENT } from "@/lib/fonts/runtime";
import { sameFont } from "@/lib/fonts/types";
import { WebglAddon } from "@xterm/addon-webgl";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import type { ITerminalOptions, Terminal } from "@xterm/xterm";

import type { Settings } from "@/lib/api/types";
import type { TerminalSettingsSource, TerminalViewPreferences } from "./terminalViewServices";

import {
  monoStack,
  prefersLightScheme,
  prefersReducedMotion,
  resolveMotion,
  resolveTheme,
} from "@/lib/prefs/appearance";
import { useSettings } from "@/store/preferences/settings";
import { COLOR_PREVIEW_EVENT } from "@/lib/prefs/colors";
import { terminalTheme } from "./terminalTheme";

export const localTerminalSettings: TerminalSettingsSource = {
  read: () => useSettings.getState().settings,
  subscribe: (changed) =>
    useSettings.subscribe((state, previous) => {
      if (state.settings !== previous.settings) changed();
    }),
};

/** Wait for glyph metrics before opening or resizing the terminal. */
export async function waitForFont(family: string, size: number): Promise<void> {
  if (!document.fonts) return;
  const name = firstFontFamily(family);
  if (!name) return;
  let timeout: number | undefined;
  try {
    await Promise.race([
      document.fonts.load(`${size}px ${name}`),
      new Promise((resolve) => {
        timeout = window.setTimeout(resolve, 1500);
      }),
    ]);
  } catch {
    // A missing font still has a usable monospace fallback.
  } finally {
    window.clearTimeout(timeout);
  }
}

/** A font choice can change while its initial load is still pending. */
export async function waitForCurrentTerminalFont(
  cancelled: () => boolean,
  source: TerminalSettingsSource = localTerminalSettings,
): Promise<void> {
  while (!cancelled()) {
    const before = source.read();
    if (before.fontSelections?.mono) await ensureFont(before.fontSelections.mono);
    await waitForFont(monoStack(before.monoFont, before.fontSelections?.mono), before.monoFontSize);
    const after = source.read();
    if (
      before.monoFont === after.monoFont &&
      before.monoFontSize === after.monoFontSize &&
      sameFont(before.fontSelections?.mono ?? null, after.fontSelections?.mono ?? null)
    )
      return;
  }
}

export function terminalOptions(
  settings: TerminalViewPreferences,
  light = prefersLightScheme(),
  reduced = prefersReducedMotion(),
): ITerminalOptions {
  const reduceMotion = resolveMotion(settings.motion, reduced) === "reduced";
  return {
    // The official Unicode addon uses xterm's proposed Unicode provider API.
    allowProposedApi: true,
    // Let applications negotiate enhanced keys instead of guessing their input mode.
    vtExtensions: { kittyKeyboard: true },
    fontFamily: monoStack(settings.monoFont, settings.fontSelections?.mono),
    fontSize: settings.monoFontSize,
    lineHeight: settings.terminalLineHeight,
    cursorStyle: settings.terminalCursorStyle,
    cursorBlink: settings.terminalCursorBlink,
    cursorInactiveStyle: settings.terminalInactiveCursorStyle,
    scrollback: settings.terminalScrollback,
    scrollSensitivity: settings.terminalScrollSensitivity,
    smoothScrollDuration: settings.terminalSmoothScrolling && !reduceMotion ? 100 : 0,
    scrollOnUserInput: settings.terminalScrollOnInput,
    theme: terminalTheme(resolveTheme(settings.theme, light), settings.colors),
  };
}

function sameOptionValues(left: object | undefined, right: object | undefined): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const entries = Object.entries(left);
  return (
    entries.length === Object.keys(right).length &&
    entries.every(([key, value]) => value === Reflect.get(right, key))
  );
}

/** Shares live preferences and the official renderer lifecycle with the local preview. */
export function bindTerminalSettings(
  terminal: Terminal,
  fit: () => void,
  {
    minimumScrollback = 0,
    source = localTerminalSettings,
  }: { minimumScrollback?: number; source?: TerminalSettingsSource } = {},
) {
  // Configure widths before any output: Unicode 6 counts ❌ as one column and
  // splits emoji sequences, moving table borders and TUI cursor positions.
  terminal.loadAddon(new UnicodeGraphemesAddon());
  let disposed = false;
  let frame: number | null = null;
  let fontRevision = 0;
  let requestedFont = terminal.options.fontFamily;
  let requestedSize = terminal.options.fontSize;
  let rendererMode: Settings["terminalRenderer"] | null = null;
  let webgl: WebglAddon | null = null;
  let contextLoss: { dispose: () => void } | null = null;
  const colorScheme = window.matchMedia("(prefers-color-scheme: light)");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const requestLayout = () => {
    if (disposed || frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (disposed) return;
      fit();
      terminal.refresh(0, Math.max(0, terminal.rows - 1));
    });
  };
  const releaseRenderer = () => {
    contextLoss?.dispose();
    contextLoss = null;
    const addon = webgl;
    webgl = null;
    addon?.dispose();
  };
  const updateRenderer = (mode: Settings["terminalRenderer"]) => {
    // A failed/lost context is retried only after explicitly switching away and back.
    if (rendererMode === mode) return;
    rendererMode = mode;
    releaseRenderer();
    if (mode === "auto") {
      try {
        webgl = new WebglAddon();
        contextLoss = webgl.onContextLoss(() => {
          if (disposed || !webgl) return;
          releaseRenderer();
          requestLayout();
        });
        terminal.loadAddon(webgl);
      } catch {
        // The DOM renderer remains available on remote desktops and older GPUs.
        releaseRenderer();
      }
    }
    requestLayout();
  };
  const apply = () => {
    if (disposed) return;
    const settings = source.read();
    const next = terminalOptions(settings, colorScheme.matches, motion.matches);
    next.scrollback = Math.max(minimumScrollback, next.scrollback ?? 0);
    const { fontFamily, fontSize, theme, vtExtensions, ...otherOptions } = next;
    const fontChanged = requestedFont !== fontFamily || requestedSize !== fontSize;
    const dimensionsChanged = terminal.options.lineHeight !== next.lineHeight;
    Object.assign(terminal.options, otherOptions);
    // Native model refreshes deserialize equal preferences into fresh objects.
    // Reassigning an equal theme makes xterm clear its WebGL glyph model.
    if (!sameOptionValues(terminal.options.theme, theme)) terminal.options.theme = theme;
    if (!sameOptionValues(terminal.options.vtExtensions, vtExtensions))
      terminal.options.vtExtensions = vtExtensions;
    updateRenderer(settings.lightweightMode ? "dom" : settings.terminalRenderer);
    if (dimensionsChanged) requestLayout();
    if (fontChanged) {
      requestedFont = fontFamily;
      requestedSize = fontSize;
      const revision = ++fontRevision;
      const loaded = settings.fontSelections?.mono
        ? ensureFont(settings.fontSelections.mono).then(() => waitForFont(fontFamily!, fontSize!))
        : waitForFont(fontFamily!, fontSize!);
      void loaded.then(() => {
        if (disposed || revision !== fontRevision) return;
        // Setting these only after loading lets xterm measure the real glyphs.
        terminal.options.fontFamily = fontFamily;
        terminal.options.fontSize = fontSize;
        requestLayout();
      });
    }
  };
  apply();
  const fontsReady = () => {
    requestedFont = undefined;
    apply();
  };
  const unsubscribe = source.subscribe(apply);
  window.addEventListener(FONT_READY_EVENT, fontsReady);
  colorScheme.addEventListener("change", apply);
  motion.addEventListener("change", apply);
  window.addEventListener(COLOR_PREVIEW_EVENT, apply);
  return {
    requestLayout,
    dispose: () => {
      disposed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      unsubscribe();
      window.removeEventListener(FONT_READY_EVENT, fontsReady);
      colorScheme.removeEventListener("change", apply);
      motion.removeEventListener("change", apply);
      window.removeEventListener(COLOR_PREVIEW_EVENT, apply);
      releaseRenderer();
    },
  };
}
