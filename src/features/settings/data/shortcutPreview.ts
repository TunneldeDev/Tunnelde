import {
  terminalBindingCustomized,
  terminalCopyAllowed,
  terminalSequenceFor,
  terminalShortcutIds,
} from "@/features/terminal/runtime/terminalKeyboard";
import {
  matchingBindings,
  orderShortcuts,
  workbenchMatches,
  type ShortcutKey,
} from "@/lib/keyboard/plan";
import {
  isMacKeyboard,
  normalizeShortcut,
  type ShortcutCommand,
  type ShortcutOverrides,
} from "@/lib/keyboard/registry";
import type { ShortcutRules } from "@/lib/keyboard/rules";
import { editorShortcutIds, fileShortcutIds } from "@/lib/keyboard/scopes";

export const previewTargets = [
  "terminal",
  "selection",
  "workbench",
  "text",
  "files",
  "emptyFiles",
  "editor",
  "remote",
] as const;
export type PreviewTarget = (typeof previewTargets)[number];

export function previewFocus(target: PreviewTarget) {
  const terminal = target === "terminal" || target === "selection";
  const files = target === "files" || target === "emptyFiles";
  return {
    terminal,
    files,
    // FileTypeSelect receives focus inside the list. Workbench filtering sees
    // an input, while the file provider treats it as a list, not a path field.
    text: files || target === "text" || target === "editor",
    canDetach: terminal || files,
  };
}

/** Record search stores display labels, including platform symbols and punctuation. */
export function previewBinding(value: string) {
  const parts = value
    .trim()
    .replace(/−/g, "-")
    .replace(/(^|\+)\+$/, "$1Plus")
    .split("+");
  const key = parts.pop()?.trim();
  if (!key || Object.hasOwn(Object.prototype, key)) return null;
  const modifiers = parts.map((part) => {
    switch (part.trim().toLowerCase()) {
      case "mod":
        return "Mod";
      case "ctrl":
        return "Ctrl";
      case "meta":
      case "cmd":
      case "⌘":
        return "Meta";
      case "alt":
      case "⌥":
        return "Alt";
      case "shift":
        return "Shift";
      default:
        return part;
    }
  });
  return normalizeShortcut([...modifiers, key].join("+"));
}

// Describe a single press with plain values. Never construct or dispatch a keyboard event.
function keyFor(binding: string, mac: boolean): ShortcutKey {
  const parts = binding.split("+");
  const key = parts.pop()!;
  return {
    key: key.length === 1 && !parts.includes("Shift") ? key.toLowerCase() : key,
    code: /^[A-Z]$/.test(key) ? "Key" + key : /^[0-9]$/.test(key) ? "Digit" + key : key,
    ctrlKey: parts.includes("Ctrl") || (parts.includes("Mod") && !mac),
    metaKey: parts.includes("Meta") || (parts.includes("Mod") && mac),
    altKey: parts.includes("Alt"),
    shiftKey: parts.includes("Shift"),
    isComposing: false,
  };
}

const outcomes = {
  terminal: { yes: "terminalConsumed", no: "terminalPass", maybe: "terminalMaybe" },
  control: { yes: "consumed", no: "pass", maybe: "maybe" },
} as const;
// Detached terminal tab actions are supplied by the Windows terminal adapter.
// Keep this list local until the adapter's shared navigation module lands in dev.
const detachedTerminalTabCommands = [
  "tab.close",
  "tab.next",
  "tab.previous",
  ...Array.from({ length: 9 }, (_, index) => `tab.focus${index + 1}`),
];

interface PreviewInput {
  binding: string;
  target: PreviewTarget;
  detached: boolean;
  definitions: readonly ShortcutCommand[];
  overrides: ShortcutOverrides;
  rules: ShortcutRules;
}

export function previewShortcut({
  binding,
  target,
  detached,
  definitions,
  overrides,
  rules,
}: PreviewInput) {
  const mac = isMacKeyboard();
  const key = keyFor(binding, mac);
  const focus = previewFocus(target);
  const isolated = detached && focus.canDetach;
  const settings = { keyboardShortcuts: overrides, shortcutRules: rules };
  const ids = focus.terminal
    ? terminalShortcutIds
    : focus.files
      ? fileShortcutIds({
          text: false,
          tree: false,
          ready: true,
          selected: target === "files" ? 1 : 0,
          primary: target === "files",
        })
      : target === "editor"
        ? editorShortcutIds(definitions.filter((item) => item.scope === "editor"))
        : [];
  const local = matchingBindings(
    key,
    definitions.filter(({ id }) => ids.includes(id)),
    overrides,
    mac,
  );
  const detachedDefinitions =
    isolated && focus.terminal
      ? definitions.filter(({ id }) => detachedTerminalTabCommands.includes(id))
      : definitions;
  const workbenchFocus = isolated && focus.terminal ? { ...focus, terminal: false } : focus;
  const global =
    target === "remote" || (isolated && !focus.terminal)
      ? { matches: [], reserved: false, localOnly: false }
      : workbenchMatches(key, detachedDefinitions, settings, workbenchFocus, local, mac);
  const ordered = orderShortcuts([...local, ...global.matches], rules);

  // The editor advertises plugin commands only for matching file extensions.
  // Without those providers a built-in local may regain exclusive ownership.
  const needsPlugin =
    target === "editor" &&
    local.some(({ command }) => command.plugin) &&
    workbenchMatches(
      key,
      definitions,
      settings,
      focus,
      local.filter(({ command }) => !command.plugin),
      mac,
    ).localOnly;

  function acceptance(command: ShortcutCommand) {
    const { id } = command;
    if (id === "terminal.copy") {
      const allowed = terminalCopyAllowed(key, mac, target === "selection");
      if (allowed === false) return "noSelection";
      if (allowed === undefined) return "mouseMode";
    } else if (command.scope === "terminal" && terminalSequenceFor(id) !== null) {
      const customized = terminalBindingCustomized(key, id, settings);
      if (terminalSequenceFor(id, true, customized) === null) return "keyboardMode";
    } else if (id === "editor.undo" || id === "editor.redo") return "history";
    else if (command.scope === "editor" && command.plugin) return "fileType";
    else if (needsPlugin && command.scope === "workbench" && id !== "tab.close") return "fileType";
    else if (id === "tab.keepOpen" || (focus.terminal && /^tab\.focus[1-9]$/.test(id)))
      return "tabs";
    return "accepted";
  }

  // A declined block has no effect. A possible block leaves a second path in
  // which later commands still run. Any definite consumer closes that path.
  type Decision = "yes" | "no" | "maybe";
  let consumed: Decision = "no";
  let stopped: Decision = "no";
  const steps = [];
  for (const { command, binding, rule, consumes, stops } of ordered) {
    const status: "blocked" | ReturnType<typeof acceptance> =
      stopped === "yes" ? "blocked" : acceptance(command);
    steps.push({ command, binding, rule, status, conditional: stopped === "maybe" } as const);
    if (status === "blocked" || status === "noSelection") continue;
    const accepted: Decision = status === "accepted" ? "yes" : "maybe";
    if (consumes && consumed !== "yes") consumed = accepted;
    if (stops) stopped = accepted;
  }
  const outcome =
    target === "remote"
      ? "remoteInput"
      : outcomes[focus.terminal ? "terminal" : "control"][consumed];
  return { outcome, steps, localOnly: global.localOnly, reserved: global.reserved } as const;
}
