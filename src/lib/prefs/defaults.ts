import type { MonoFont, Settings } from "../api/types";
import { defaultHostListPreferences } from "@/lib/hosts/columns";

export const MONO_FONT_SIZE_MIN = 10;
export const MONO_FONT_SIZE_MAX = 32;
export const UI_FONT_SIZE_MIN = 11;
export const UI_FONT_SIZE_MAX = 20;

export const TERMINAL_CLIPBOARD_DEFAULTS = {
  terminalEnhancedClipboard: true,
  terminalClipboardUploadDirectory: "/tmp/tunnelde-clipboard",
} as const;

export const MONITOR_DEFAULTS = {
  monitorBackground: true,
  monitorMode: "panel",
  monitorBackgroundIntervalMs: 0,
  monitorWindowMinutes: 15,
  monitorHistoryMinutes: 1440,
} as const;

export function createDefaultSettings(platform = "unknown"): Settings {
  return {
    hostList: defaultHostListPreferences(),
    network: { profiles: [], defaultProxy: "", features: {} },
    keyboardShortcuts: {},
    shortcutRules: {},
    showShortcutDetails: false,
    language: "system",
    settingsNavigationDepth: "2",
    theme: "system",
    accent: "blue",
    colors: {},
    density: "comfortable",
    uiFontSize: 13,
    monoFontSize: 14,
    monoFont: "fira-code",
    fontSelections: { ui: null, mono: null, editorCjk: null },
    sidebarWidth: 272,
    rightPanel: false,
    rightPanelWidth: 296,
    userCss: "",
    autoCheckUpdates: true,
    updateChannel: "stable",
    updateSource: "github",
    updateSourceUrl: "",
    updateCheckInterval: "daily",
    skippedVersion: null,
    lastUpdateCheck: null,
    closeToTray: false,
    releaseWebviewInTray: true,
    lightweightMode: false,
    showDockIconInBackground: false,
    titleBarStyle: platform === "windows" ? "compact" : "system",
    recordTerminalHistory: false,
    preloadDirs: true,
    preloadCount: 4,
    motion: "system",
    showStatusBar: true,
    uiProviders: {},
    mountHostDetailsSelection: null,
    restoreWorkspace: true,
    disconnectOnPanelClose: true,
    hostActivation: "details",
    hostDirectConnect: true,
    terminalScrollback: 10_000,
    terminalLineHeight: 1.2,
    terminalCursorStyle: "block",
    terminalCursorBlink: true,
    terminalInactiveCursorStyle: "outline",
    terminalScrollSensitivity: 1,
    terminalSmoothScrolling: false,
    terminalScrollOnInput: true,
    terminalCommandSuggestions: true,
    terminalCopyOnSelect: false,
    terminalApplicationClipboard: true,
    ...TERMINAL_CLIPBOARD_DEFAULTS,
    terminalRightClick: "menu",
    terminalRenderer: "auto",
    fileIconTheme: "auto",
    applicationIcon: "auto",
    filesShowHidden: false,
    filesFoldersFirst: true,
    filesSortBy: "name",
    filesSortDirection: "asc",
    transferOptimization: true,
    transferLinkPrompt: "beforeCopy",
    transferCompression: true,
    transferConcurrency: 0,
    transferChunkKib: 0,
    transferRequests: 0,
    transferUploadLimitKib: 0,
    transferDownloadLimitKib: 0,
    editorWordWrap: false,
    editorTabSize: 4,
    editorSpellCheck: false,
    editorDraftRecovery: true,
    monitorIntervalMs: 3000,
    ...MONITOR_DEFAULTS,
  };
}

export const DEFAULT_SETTINGS = createDefaultSettings();

export type AccentLabelKey =
  | "settings.accentBlue"
  | "settings.accentCyan"
  | "settings.accentGreen"
  | "settings.accentOrange"
  | "settings.accentViolet";

export const ACCENT_SWATCHES: Array<{ id: string; color: string; labelKey: AccentLabelKey }> = [
  { id: "blue", color: "#9fb5cc", labelKey: "settings.accentBlue" },
  { id: "cyan", color: "#35e0ff", labelKey: "settings.accentCyan" },
  { id: "green", color: "#3ddc97", labelKey: "settings.accentGreen" },
  { id: "orange", color: "#f2b84b", labelKey: "settings.accentOrange" },
  { id: "violet", color: "#8b7cf6", labelKey: "settings.accentViolet" },
];

/** Font families ship with the app, so the names stay untranslated. */
export const MONO_FONT_OPTIONS: Array<{ value: MonoFont; label: string }> = [
  { value: "fira-code", label: "Fira Code" },
  { value: "jetbrains-mono", label: "JetBrains Mono" },
  { value: "plex-mono", label: "IBM Plex Mono" },
  { value: "system", label: "System" },
];
