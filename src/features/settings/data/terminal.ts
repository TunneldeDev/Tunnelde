import type { SettingsGroup } from "../catalog";

export const TERMINAL_GROUPS: SettingsGroup[] = [
  {
    id: "rendering",
    label: "settings.groups.rendering",
    keys: ["terminalLineHeight", "terminalRenderer"],
    preview: "terminal",
  },
  {
    id: "cursor",
    label: "settings.groups.cursor",
    keys: ["terminalCursorStyle", "terminalCursorBlink", "terminalInactiveCursorStyle"],
  },
  {
    id: "scrolling",
    label: "settings.groups.scrolling",
    keys: [
      "terminalScrollback",
      "terminalScrollSensitivity",
      "terminalSmoothScrolling",
      "terminalScrollOnInput",
    ],
  },
  {
    id: "input",
    label: "settings.groups.input",
    keys: ["terminalCommandSuggestions"],
  },
  {
    id: "clipboard",
    label: "settings.groups.clipboard",
    keys: [
      "terminalCopyOnSelect",
      "terminalApplicationClipboard",
      "terminalRightClick",
      "terminalEnhancedClipboard",
      "terminalClipboardUploadDirectory",
    ],
  },
  { id: "history", label: "settings.groups.history", keys: ["recordTerminalHistory"] },
];
