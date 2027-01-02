import type { Settings, SettingsPatch } from "@/lib/api/types";
import { MONITOR_DEFAULTS, TERMINAL_CLIPBOARD_DEFAULTS } from "./defaults";

/** Explicit allowlist: runtime metadata, host data and plugin secrets never leave their stores. */
export const PORTABLE_SETTING_KEYS = [
  "hostList",
  "network",
  "language",
  "settingsNavigationDepth",
  "theme",
  "accent",
  "colors",
  "density",
  "uiFontSize",
  "monoFontSize",
  "monoFont",
  "fontSelections",
  "sidebarWidth",
  "rightPanel",
  "rightPanelWidth",
  "userCss",
  "autoCheckUpdates",
  "updateChannel",
  "updateSource",
  "updateSourceUrl",
  "updateCheckInterval",
  "closeToTray",
  "releaseWebviewInTray",
  "lightweightMode",
  "showDockIconInBackground",
  "titleBarStyle",
  "applicationIcon",
  "recordTerminalHistory",
  "preloadDirs",
  "preloadCount",
  "motion",
  "showStatusBar",
  "uiProviders",
  "restoreWorkspace",
  "disconnectOnPanelClose",
  "hostActivation",
  "hostDirectConnect",
  "terminalScrollback",
  "terminalLineHeight",
  "terminalCursorStyle",
  "terminalCursorBlink",
  "terminalInactiveCursorStyle",
  "terminalScrollSensitivity",
  "terminalSmoothScrolling",
  "terminalScrollOnInput",
  "terminalCommandSuggestions",
  "terminalCopyOnSelect",
  "terminalApplicationClipboard",
  "terminalEnhancedClipboard",
  "terminalClipboardUploadDirectory",
  "terminalRightClick",
  "terminalRenderer",
  "fileIconTheme",
  "filesShowHidden",
  "filesFoldersFirst",
  "filesSortBy",
  "filesSortDirection",
  "transferOptimization",
  "transferLinkPrompt",
  "transferCompression",
  "transferConcurrency",
  "transferChunkKib",
  "transferRequests",
  "transferUploadLimitKib",
  "transferDownloadLimitKib",
  "editorWordWrap",
  "editorTabSize",
  "editorSpellCheck",
  "monitorIntervalMs",
  "monitorBackground",
  "monitorMode",
  "monitorBackgroundIntervalMs",
  "monitorWindowMinutes",
  "monitorHistoryMinutes",
  "keyboardShortcuts",
  "shortcutRules",
  "showShortcutDetails",
] as const;

export type PortableSettings = SettingsPatch;
export interface SettingsProfile {
  id: string;
  name: string;
  settings: PortableSettings;
  updatedAt: number;
}
export interface SettingsProfilesSnapshot {
  profiles: SettingsProfile[];
  revision: string;
  activeId: string | null;
}
export type ApplySettingsProfile =
  | { source: "saved"; id: string; revision: string }
  | { source: "import"; settings: PortableSettings };
export interface SettingsDocument {
  format: "tunnelde-settings";
  version: 1;
  name: string;
  settings: PortableSettings;
}

export function portableSettings(settings: Settings): PortableSettings {
  return structuredClone(
    Object.fromEntries(
      PORTABLE_SETTING_KEYS.filter((key) => key in settings).map((key) => [
        key,
        settings[key as keyof Settings],
      ]),
    ),
  );
}

/** Compare object keys recursively, without depending on JSON property ordering. */
export function sameSettings(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null)
    return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const entries = Object.entries(left);
  return (
    entries.length === Object.keys(right).length &&
    entries.every(
      ([key, value]) =>
        Object.hasOwn(right, key) && sameSettings(value, (right as Record<string, unknown>)[key]),
    )
  );
}

export function profileMatches(profile: SettingsProfile, settings: Settings): boolean {
  return profileMatchesSnapshot(profile, portableSettings(settings));
}

export function profileMatchesSnapshot(
  profile: SettingsProfile,
  snapshot: PortableSettings,
): boolean {
  // Old stored bodies stay revision-bound. Compare with the defaults native activation supplies.
  return sameSettings(
    { ...MONITOR_DEFAULTS, ...TERMINAL_CLIPBOARD_DEFAULTS, ...profile.settings },
    snapshot,
  );
}
