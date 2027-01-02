import type { Settings } from "@/lib/api/types";

/** The virtual editor owns this format. Values still use the ordered settings writer. */
type EditableKey = Exclude<keyof Settings, "skippedVersion" | "lastUpdateCheck">;
type FieldPath = readonly [string, string] | readonly ["network"];

// Explicit paths keep new preferences from silently appearing at the document root.
export const SETTINGS_JSON_PATHS = {
  language: ["general", "language"],
  settingsNavigationDepth: ["general", "navigationDepth"],
  closeToTray: ["general", "closeToTray"],
  releaseWebviewInTray: ["general", "releaseWebviewInTray"],
  lightweightMode: ["general", "lightweightMode"],
  showDockIconInBackground: ["general", "showDockIconInBackground"],
  theme: ["appearance", "theme"],
  accent: ["appearance", "accent"],
  colors: ["appearance", "colors"],
  density: ["appearance", "density"],
  uiFontSize: ["appearance", "fontSize"],
  monoFontSize: ["appearance", "monoFontSize"],
  monoFont: ["appearance", "monoFont"],
  fontSelections: ["appearance", "fontSelections"],
  motion: ["appearance", "motion"],
  userCss: ["appearance", "userCss"],
  titleBarStyle: ["appearance", "titleBarStyle"],
  applicationIcon: ["appearance", "applicationIcon"],
  hostList: ["workspace", "hostList"],
  sidebarWidth: ["workspace", "sidebarWidth"],
  rightPanel: ["workspace", "rightPanel"],
  rightPanelWidth: ["workspace", "rightPanelWidth"],
  showStatusBar: ["workspace", "showStatusBar"],
  restoreWorkspace: ["workspace", "restore"],
  disconnectOnPanelClose: ["workspace", "disconnectOnPanelClose"],
  hostActivation: ["workspace", "hostActivation"],
  hostDirectConnect: ["workspace", "hostDirectConnect"],
  terminalScrollback: ["terminal", "scrollback"],
  terminalLineHeight: ["terminal", "lineHeight"],
  terminalCursorStyle: ["terminal", "cursorStyle"],
  terminalCursorBlink: ["terminal", "cursorBlink"],
  terminalInactiveCursorStyle: ["terminal", "inactiveCursorStyle"],
  terminalScrollSensitivity: ["terminal", "scrollSensitivity"],
  terminalSmoothScrolling: ["terminal", "smoothScrolling"],
  terminalScrollOnInput: ["terminal", "scrollOnInput"],
  terminalCommandSuggestions: ["terminal", "commandSuggestions"],
  terminalCopyOnSelect: ["terminal", "copyOnSelect"],
  terminalApplicationClipboard: ["terminal", "applicationClipboard"],
  terminalEnhancedClipboard: ["terminal", "enhancedClipboard"],
  terminalClipboardUploadDirectory: ["terminal", "clipboardUploadDirectory"],
  terminalRightClick: ["terminal", "rightClick"],
  terminalRenderer: ["terminal", "renderer"],
  recordTerminalHistory: ["terminal", "recordHistory"],
  filesShowHidden: ["files", "showHidden"],
  filesFoldersFirst: ["files", "foldersFirst"],
  filesSortBy: ["files", "sortBy"],
  filesSortDirection: ["files", "sortDirection"],
  fileIconTheme: ["files", "iconTheme"],
  preloadDirs: ["files", "preload"],
  preloadCount: ["files", "preloadCount"],
  transferOptimization: ["transfers", "optimization"],
  transferLinkPrompt: ["transfers", "linkPrompt"],
  transferCompression: ["transfers", "compression"],
  transferConcurrency: ["transfers", "concurrency"],
  transferChunkKib: ["transfers", "chunkKib"],
  transferRequests: ["transfers", "requests"],
  transferUploadLimitKib: ["transfers", "uploadLimitKib"],
  transferDownloadLimitKib: ["transfers", "downloadLimitKib"],
  editorWordWrap: ["editor", "wordWrap"],
  editorTabSize: ["editor", "tabSize"],
  editorSpellCheck: ["editor", "spellCheck"],
  editorDraftRecovery: ["editor", "draftRecovery"],
  monitorIntervalMs: ["monitoring", "intervalMs"],
  monitorBackground: ["monitoring", "background"],
  monitorMode: ["monitoring", "mode"],
  monitorBackgroundIntervalMs: ["monitoring", "backgroundIntervalMs"],
  monitorWindowMinutes: ["monitoring", "windowMinutes"],
  monitorHistoryMinutes: ["monitoring", "historyMinutes"],
  keyboardShortcuts: ["shortcuts", "bindings"],
  shortcutRules: ["shortcuts", "rules"],
  showShortcutDetails: ["shortcuts", "showDetails"],
  network: ["network"],
  autoCheckUpdates: ["updates", "autoCheck"],
  updateChannel: ["updates", "channel"],
  updateSource: ["updates", "source"],
  updateSourceUrl: ["updates", "sourceUrl"],
  updateCheckInterval: ["updates", "interval"],
  uiProviders: ["plugins", "uiProviders"],
  mountHostDetailsSelection: ["plugins", "mountHostDetailsSelection"],
} as const satisfies Record<EditableKey, FieldPath>;

const fields = Object.entries(SETTINGS_JSON_PATHS);
const groups = new Set<string>(fields.map(([, [group]]) => group));
const keysByPath = new Map(fields.map(([key, path]) => [path.join("."), key]));

export function settingsJsonSnapshot(
  settings: Partial<Settings> | Record<string, unknown>,
): Record<string, unknown> {
  const document: Record<string, unknown> = {};
  for (const [key, [group, field]] of fields) {
    if (!Object.hasOwn(settings, key)) continue;
    if (field === undefined) document[group] = settings[key as EditableKey];
    else {
      const section = (document[group] ??= {}) as Record<string, unknown>;
      section[field] = settings[key as EditableKey];
    }
  }
  return document;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Return owner keys for diff/conflict checks, including pre-tree recovered drafts.
 * Object-valued leaves retain literal IDs, dots, arrays and empty-map semantics. */
export function parseSettingsJson(text: string): Record<string, unknown> {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error("settings.jsonInvalid");
  }
  if (!object(document)) throw new Error("settings.jsonObjectRequired");
  const values: Record<string, unknown> = {};
  const assign = (key: string, value: unknown) => {
    if (Object.hasOwn(values, key)) throw new Error("settings.jsonDuplicateKey");
    values[key] = value;
  };
  for (const [group, content] of Object.entries(document)) {
    if (Object.hasOwn(SETTINGS_JSON_PATHS, group)) {
      assign(group, content);
      continue;
    }
    if (!groups.has(group)) throw new Error("settings.jsonUnknownKey");
    if (!object(content)) throw new Error("settings.jsonObjectRequired");
    for (const [field, value] of Object.entries(content)) {
      const key = keysByPath.get(`${group}.${field}`);
      if (!key) throw new Error("settings.jsonUnknownKey");
      assign(key, value);
    }
  }
  return values;
}
