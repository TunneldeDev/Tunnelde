import { searchText } from "@/lib/search/query";
import type { PluginInfo } from "@/lib/api/types";
import { parseShortcutQuery } from "./query";
import { numberedTabCommands } from "./tabNavigation";

export type ShortcutOverrides = Record<string, string[]>;
export type CommandScope = "workbench" | "files" | "editor" | "terminal";

export interface ShortcutCommand {
  id: string;
  label: string;
  scope: CommandScope;
  defaults: string[];
  macDefaults?: string[];
  input?: boolean;
  title?: string;
  plugin?: { id: string; command?: string; view?: string };
}

const command = (
  id: string,
  label: string,
  scope: CommandScope,
  defaults: string[],
  extra: Partial<ShortcutCommand> = {},
): ShortcutCommand => ({ id, label, scope, defaults, ...extra });

/** Application commands, shared by the router, palette and keyboard editor.
 * Widget navigation (arrows, Escape, Tab) remains local to each widget. */
export const SHORTCUT_COMMANDS: ShortcutCommand[] = [
  command("palette.open", "palette.title", "workbench", ["F1", "Mod+K", "Mod+Shift+P"], {
    input: true,
  }),
  command("palette.files", "palette.files", "workbench", ["Mod+P"], { input: true }),
  command("palette.content", "palette.content", "workbench", ["Mod+Shift+F"], { input: true }),
  command("page.settings", "nav.settings", "workbench", ["Mod+Comma"], { input: true }),
  command("keyboard.shortcuts", "shortcuts.title", "workbench", ["Mod+Shift+F12"], { input: true }),
  command("host.new", "sidebar.newHost", "workbench", ["Mod+N", "Mod+Shift+N"]),
  command("connection.methods", "connectionMethods.title", "workbench", []),
  command("sidebar.toggle", "shortcuts.toggleSidebar", "workbench", ["Mod+B"]),
  command("page.welcome", "nav.welcome", "workbench", []),
  command("tour.open", "tour.title", "workbench", []),
  command("page.about", "nav.about", "workbench", []),
  command("sidebar.knownHosts", "settings.knownHosts", "workbench", []),
  command("sidebar.forwarding", "forward.panelTitle", "workbench", []),
  command("sidebar.plugins", "settings.plugins", "workbench", []),
  command("sidebar.output", "output.show", "workbench", ["Mod+Shift+U"], { input: true }),
  command("preview.showPanel", "preview.showPanel", "workbench", [], { input: true }),
  command("app.reload", "restart.reload", "workbench", []),
  command("app.restart", "restart.command", "workbench", []),
  command("panel.restoreWorkbench", "providers.restore", "workbench", [], { input: true }),
  command("update.check", "updates.check", "workbench", []),
  command("transfers.show", "tasks.title", "workbench", [], { input: true }),
  command("theme.cycle", "shortcuts.cycleTheme", "workbench", []),
  command("font.increase", "shortcuts.fontIncrease", "workbench", [
    "Mod+Equal",
    "Mod+Shift+Equal",
    "Mod+Plus",
  ]),
  command("font.decrease", "shortcuts.fontDecrease", "workbench", ["Mod+Minus"]),
  command("font.reset", "shortcuts.fontReset", "workbench", ["Mod+0"]),
  command("tab.close", "tab.close", "workbench", ["Mod+W"], { input: true }),
  command("tab.keepOpen", "tab.keepOpen", "workbench", []),
  command("pane.close", "shortcuts.closePane", "workbench", ["Mod+Shift+W"]),
  command("tab.splitRight", "tab.splitRight", "workbench", ["Mod+Backslash"]),
  command("tab.splitDown", "tab.splitDown", "workbench", ["Mod+Shift+Backslash"]),
  command("tab.next", "shortcuts.nextTab", "workbench", ["Mod+Tab"]),
  command("tab.previous", "shortcuts.previousTab", "workbench", ["Mod+Shift+Tab"]),
  ...numberedTabCommands.map((id, i) =>
    command(id, "shortcuts.focusTab", "workbench", [`Mod+${i + 1}`]),
  ),
  command("editor.save", "editor.save", "editor", ["Mod+S"]),
  command("editor.undo", "editor.undo", "editor", ["Mod+Z"]),
  command("editor.redo", "editor.redo", "editor", ["Mod+Shift+Z", "Mod+Y"], {
    macDefaults: ["Meta+Shift+Z"],
  }),
  command("terminal.copy", "terminal.copy", "terminal", ["Mod+C", "Mod+Shift+C", "Ctrl+Insert"], {
    macDefaults: ["Meta+C", "Meta+Shift+C"],
  }),
  command(
    "terminal.paste",
    "terminal.paste",
    "terminal",
    ["Mod+V", "Mod+Shift+V", "Shift+Insert"],
    { macDefaults: ["Meta+V", "Meta+Shift+V"] },
  ),
  command("terminal.lineStart", "terminal.lineStart", "terminal", [], {
    macDefaults: ["Meta+ArrowLeft"],
  }),
  command("terminal.selectAll", "terminal.selectAll", "terminal", [], { macDefaults: ["Meta+A"] }),
  command("terminal.lineEnd", "terminal.lineEnd", "terminal", [], {
    macDefaults: ["Meta+ArrowRight"],
  }),
  command("terminal.wordLeft", "terminal.wordLeft", "terminal", [], {
    macDefaults: ["Alt+ArrowLeft"],
  }),
  command("terminal.wordRight", "terminal.wordRight", "terminal", [], {
    macDefaults: ["Alt+ArrowRight"],
  }),
  command("terminal.deleteLineStart", "terminal.deleteLineStart", "terminal", [], {
    macDefaults: ["Meta+Backspace"],
  }),
  command("terminal.deleteLineEnd", "terminal.deleteLineEnd", "terminal", [], {
    macDefaults: ["Meta+Delete"],
  }),
  command("files.filter", "sftp.filterFiles", "files", ["Mod+F"]),
  command("files.path", "shortcuts.focusPath", "files", ["Mod+L"]),
  command("files.hidden", "sftp.showHidden", "files", ["Mod+H", "Meta+Shift+Period"], {
    macDefaults: ["Meta+Shift+Period"],
  }),
  command("files.back", "shortcuts.goBack", "files", ["Alt+ArrowLeft"]),
  command("files.forward", "shortcuts.goForward", "files", ["Alt+ArrowRight"]),
  command("files.parent", "sftp.up", "files", ["Alt+ArrowUp", "Meta+ArrowUp", "Backspace"], {
    macDefaults: ["Meta+ArrowUp", "Alt+ArrowUp"],
  }),
  command("files.refresh", "sftp.refresh", "files", ["F5"], {
    macDefaults: ["Meta+R", "F5"],
  }),
  command("files.selectAll", "shortcuts.selectAll", "files", ["Mod+A"]),
  command("files.copy", "common.copy", "files", ["Mod+C"]),
  command("files.cut", "sftp.cut", "files", ["Mod+X"]),
  command("files.paste", "common.paste", "files", ["Mod+V"]),
  command("files.undo", "common.undo", "files", ["Mod+Z"]),
  command("files.redo", "editor.redo", "files", ["Mod+Shift+Z", "Ctrl+Y"]),
  command("files.forceDelete", "sftp.permanentDelete", "files", ["Shift+Delete"], {
    macDefaults: ["Meta+Shift+Backspace"],
  }),
  command("files.newFile", "sftp.newFile", "files", ["Mod+N"]),
  command("files.newFolder", "sftp.newFolder", "files", ["Mod+Shift+N"]),
  command("files.open", "common.open", "files", ["Enter", "Meta+ArrowDown"], {
    macDefaults: ["Meta+ArrowDown"],
  }),
  command("files.preview", "sftp.preview", "files", ["Space"]),
  command("files.rename", "sftp.rename", "files", ["F2"], {
    macDefaults: ["Enter", "F2"],
  }),
  command("files.delete", "common.delete", "files", ["Delete"], {
    macDefaults: ["Meta+Backspace"],
  }),
];

export const isMacKeyboard = () => /Mac|iPhone|iPad/.test(navigator.platform);
const windowsTerminalTabCommand = (id: string) =>
  (id === "tab.close" || numberedTabCommands.includes(id)) && navigator.platform.startsWith("Win");

/** Manifest metadata is safe to list without starting a plugin or discovering Node. */
export function shortcutCommands(plugins: readonly PluginInfo[] = []): ShortcutCommand[] {
  return [
    ...SHORTCUT_COMMANDS,
    ...plugins
      .filter((plugin) => plugin.enabled !== false && plugin.runtime !== "theme")
      .flatMap((plugin) => [
        ...plugin.views
          .filter((view) => !view.provider)
          .map((view) => ({
            id: `plugin.v.${plugin.id.length}.${plugin.id}.${view.id}`,
            label: "pluginView.title",
            title: `${plugin.name}: ${view.title}`,
            scope: "workbench" as const,
            input: true,
            defaults: [],
            plugin: { id: plugin.id, view: view.id },
          })),
        ...plugin.commands
          .filter((item) => !(item.editor?.syntax === true && item.editor.format !== true))
          .map((item) => ({
            id: `plugin.c.${plugin.id.length}.${plugin.id}.${item.id}`,
            label: "pluginView.run",
            title: `${plugin.name}: ${item.title}`,
            scope: (item.editor ? "editor" : "workbench") as CommandScope,
            input: true,
            defaults: item.keybindings ?? [],
            macDefaults: item.macKeybindings,
            plugin: { id: plugin.id, command: item.id },
          })),
      ]),
  ];
}
const legacyKeys: Record<number, string> = {
  187: "Equal",
  188: "Comma",
  189: "Minus",
  190: "Period",
  220: "Backslash",
};
const aliases: Record<string, string> = {
  ",": "Comma",
  ".": "Period",
  "\\": "Backslash",
  "|": "Backslash",
  "=": "Equal",
  "+": "Plus",
  "-": "Minus",
  " ": "Space",
  Esc: "Escape",
};
const namedKeys = [
  "Comma",
  "Period",
  "Backslash",
  "Equal",
  "Plus",
  "Minus",
  "Space",
  "Escape",
  "Tab",
  "Enter",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
];

export function normalizeShortcut(value: string): string | null {
  const parts = value
    .trim()
    .split("+")
    .map((part) => part.trim());
  const raw = parts.pop();
  if (!raw || parts.some((part) => !["Mod", "Ctrl", "Meta", "Alt", "Shift"].includes(part)))
    return null;
  const modifiers = [...new Set(parts)];
  if (
    modifiers.length !== parts.length ||
    (modifiers.includes("Mod") && (modifiers.includes("Ctrl") || modifiers.includes("Meta"))) ||
    (modifiers.includes("Ctrl") && modifiers.includes("Meta"))
  )
    return null;
  const key =
    aliases[raw] ??
    namedKeys.find((item) => item.toLowerCase() === raw.toLowerCase()) ??
    (/^[a-z0-9]$/i.test(raw) || /^F([1-9]|1[0-9]|2[0-4])$/i.test(raw) ? raw.toUpperCase() : null);
  if (!key) return null;
  return [
    ...["Mod", "Ctrl", "Meta", "Alt", "Shift"].filter((part) => modifiers.includes(part)),
    key,
  ].join("+");
}

type KeyEvent = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing"
> & { keyCode?: number; getModifierState?: (key: string) => boolean };
function eventKey(event: KeyEvent): string {
  if (["Comma", "Period", "Backslash", "Equal", "Minus"].includes(event.code)) return event.code;
  if (event.altKey && /^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
  const legacy = event.keyCode === undefined ? undefined : legacyKeys[event.keyCode];
  if (legacy) return legacy;
  return aliases[event.key] ?? event.key.toUpperCase();
}

/** Windows IMEs can mark the comma key as composing even when Ctrl is held.
 * The physical comma chord still belongs to the application, not the IME. */
export function isPrimaryCommaShortcut(event: KeyEvent): boolean {
  return (
    (event.code === "Comma" || event.keyCode === 188) &&
    event.ctrlKey !== event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

export function shortcutMatches(event: KeyEvent, binding: string): boolean {
  if (
    ((event.isComposing || event.keyCode === 229) && !isPrimaryCommaShortcut(event)) ||
    event.getModifierState?.("AltGraph") ||
    (event.ctrlKey && event.metaKey)
  )
    return false;
  const normalized = normalizeShortcut(binding);
  if (!normalized) return false;
  const parts = normalized.split("+");
  const key = parts.pop()!;
  const mod = parts.includes("Mod");
  if (
    (mod
      ? !(event.ctrlKey !== event.metaKey)
      : event.ctrlKey !== parts.includes("Ctrl") || event.metaKey !== parts.includes("Meta")) ||
    event.altKey !== parts.includes("Alt") ||
    event.shiftKey !== parts.includes("Shift")
  )
    return false;
  return eventKey(event).toLowerCase() === key.toLowerCase();
}

export function bindingsFor(
  id: string,
  overrides: ShortcutOverrides = {},
  mac = isMacKeyboard(),
  definitions: readonly ShortcutCommand[] = SHORTCUT_COMMANDS,
): string[] {
  const definition = definitions.find((item) => item.id === id);
  if (!definition) return [];
  const own = overrides[id];
  if (
    id === "files.forceDelete" &&
    !Array.isArray(own) &&
    Array.isArray(overrides["files.delete"])
  ) {
    return bindingsFor("files.delete", overrides, mac, definitions)
      .filter((binding) => !normalizeShortcut(binding)!.split("+").includes("Shift"))
      .map((binding) => normalizeShortcut(`Shift+${binding}`)!);
  }
  return Array.isArray(own)
    ? own
        .filter((value) => typeof value === "string" && normalizeShortcut(value) !== null)
        .slice(0, 4)
    : ((mac ? definition.macDefaults : undefined) ?? definition.defaults);
}

export function matchesCommand(
  event: KeyEvent,
  id: string,
  overrides: ShortcutOverrides = {},
  definitions: readonly ShortcutCommand[] = SHORTCUT_COMMANDS,
): boolean {
  return bindingsFor(id, overrides, undefined, definitions).some((binding) =>
    shortcutMatches(event, binding),
  );
}

export function recordShortcut(event: KeyEvent): string | null {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    event.getModifierState?.("AltGraph") ||
    (event.ctrlKey && event.metaKey)
  )
    return null;
  const key = eventKey(event);
  const primary = isMacKeyboard() ? event.metaKey : event.ctrlKey;
  return normalizeShortcut(
    [
      ...(primary ? ["Mod"] : []),
      ...(event.ctrlKey && !primary ? ["Ctrl"] : []),
      ...(event.metaKey && !primary ? ["Meta"] : []),
      ...(event.altKey ? ["Alt"] : []),
      ...(event.shiftKey ? ["Shift"] : []),
      key,
    ].join("+"),
  );
}

export function displayShortcut(binding: string, mac = isMacKeyboard()): string {
  return binding
    .split("+")
    .map(
      (part) =>
        ({
          Mod: mac ? "⌘" : "Ctrl",
          Meta: "⌘",
          Ctrl: "Ctrl",
          Alt: mac ? "⌥" : "Alt",
          Shift: "Shift",
          Comma: ",",
          Period: ".",
          Equal: "=",
          Plus: "+",
          Minus: "−",
          Backslash: "\\",
        })[part] ?? part,
    )
    .join("+");
}

/** A plugin binding can overlap the workbench and a more specific context. */
export function shortcutConflicts(
  id: string,
  binding: string,
  overrides: ShortcutOverrides,
  definitions: readonly ShortcutCommand[] = SHORTCUT_COMMANDS,
): ShortcutCommand[] {
  const own = definitions.find((item) => item.id === id);
  if (!own) return [];
  const mac = isMacKeyboard();
  const key = displayShortcut(normalizeShortcut(binding) ?? binding, mac);
  return definitions.filter(
    (item) =>
      item.id !== id &&
      (item.scope === own.scope ||
        (item.scope === "terminal" && windowsTerminalTabCommand(own.id)) ||
        (own.scope === "terminal" && windowsTerminalTabCommand(item.id)) ||
        ((item.plugin || own.plugin) &&
          (item.scope === "workbench" || own.scope === "workbench"))) &&
      bindingsFor(item.id, overrides, mac, definitions).some(
        (other) => displayShortcut(normalizeShortcut(other) ?? other, mac) === key,
      ),
  );
}

export function shortcutConflict(
  id: string,
  binding: string,
  overrides: ShortcutOverrides,
  definitions: readonly ShortcutCommand[] = SHORTCUT_COMMANDS,
): ShortcutCommand | undefined {
  return shortcutConflicts(id, binding, overrides, definitions)[0];
}

/** Filter operators may be combined with ordinary text and an optional &. */
export function shortcutFilter(
  item: ShortcutCommand,
  query: string,
  overrides: ShortcutOverrides,
  definitions: readonly ShortcutCommand[],
  text: string,
): boolean {
  const { states, source, plugins, key, text: needle } = parseShortcutQuery(query);
  if (
    key !== undefined &&
    !bindingsFor(item.id, overrides, undefined, definitions).some(
      (binding) =>
        searchText(displayShortcut(normalizeShortcut(binding) ?? binding)) === searchText(key),
    )
  )
    return false;
  if (states.has("modified") && !Object.hasOwn(overrides, item.id)) return false;
  if (states.has("unassigned") && bindingsFor(item.id, overrides, undefined, definitions).length)
    return false;
  if (source === "plugin" && !item.plugin) return false;
  if (source === "built-in" && item.plugin) return false;
  const conflicts = states.has("conflict")
    ? bindingsFor(item.id, overrides, undefined, definitions).flatMap((key) =>
        shortcutConflicts(item.id, key, overrides, definitions),
      )
    : [];
  if (states.has("conflict") && !conflicts.length) return false;
  if (plugins.length) {
    const names = plugins.map((name) => name.toLocaleLowerCase());
    const related = [item, ...conflicts];
    if (
      !related.some(
        (command) =>
          command.plugin &&
          names.some(
            (name) =>
              command.plugin!.id.toLocaleLowerCase() === name ||
              command.title?.split(":")[0]?.toLocaleLowerCase() === name,
          ),
      )
    )
      return false;
  }
  return !needle || text.toLocaleLowerCase().includes(needle.toLocaleLowerCase());
}

export function isTextTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest("input, textarea, [contenteditable='true'], [role='textbox']")
  );
}

export function terminalAllowsCommand(
  event: KeyEvent,
  id: string,
  overrides: ShortcutOverrides,
): boolean {
  if (!event.ctrlKey || event.metaKey) return true;
  if (
    windowsTerminalTabCommand(id) ||
    id === "page.settings" ||
    id === "keyboard.shortcuts" ||
    id.startsWith("font.") ||
    id === "tab.next" ||
    id === "tab.previous"
  )
    return true;
  if (["palette.open", "palette.content", "host.new", "pane.close"].includes(id))
    return event.shiftKey;
  return Array.isArray(overrides[id]) && event.shiftKey;
}
