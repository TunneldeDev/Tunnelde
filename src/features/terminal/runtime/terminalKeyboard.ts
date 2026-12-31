import type { ShortcutKey } from "@/lib/keyboard/plan";
import type { ShortcutRules } from "@/lib/keyboard/rules";
import { matchesCommand, shortcutMatches, type ShortcutOverrides } from "@/lib/keyboard/registry";

const sequences = {
  "terminal.lineStart": { bytes: "\x01", enhanced: true },
  "terminal.lineEnd": { bytes: "\x05", enhanced: true },
  "terminal.wordLeft": { bytes: "\x1bb", enhanced: false },
  "terminal.wordRight": { bytes: "\x1bf", enhanced: false },
  "terminal.deleteLineStart": { bytes: "\x15", enhanced: true },
  "terminal.deleteLineEnd": { bytes: "\x0b", enhanced: true },
} as const;

export const terminalShortcutIds = [
  "terminal.selectAll",
  "terminal.paste",
  "terminal.copy",
  ...Object.keys(sequences),
];

/** Without a selection some TUIs own copy. A preview has no live mouse mode. */
export function terminalCopyAllowed(
  event: ShortcutKey,
  mac: boolean,
  selected: boolean,
  mouseTracking?: boolean,
): boolean | undefined {
  if (selected) return true;
  if (!mac && event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === "c")
    return false;
  return mouseTracking === undefined ? undefined : !mouseTracking;
}

export function terminalBindingCustomized(
  event: ShortcutKey,
  id: string,
  settings: { keyboardShortcuts: ShortcutOverrides; shortcutRules: ShortcutRules },
) {
  return (
    Object.hasOwn(settings.keyboardShortcuts, id) ||
    Object.keys(settings.shortcutRules?.[id] ?? {}).some((binding) =>
      shortcutMatches(event, binding),
    )
  );
}

/** Translate desktop editing gestures to terminal input, not bracketed paste.
 * Defaults are macOS-only; overrides remain available on every platform.
 * Everything else stays with xterm so application cursor and modifier modes work.
 */
export function terminalEditingSequence(
  event: KeyboardEvent,
  overrides: ShortcutOverrides,
): string | null {
  if (
    event.type !== "keydown" ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.getModifierState("AltGraph")
  )
    return null;
  const id = Object.keys(sequences).find((command) => matchesCommand(event, command, overrides));
  return id ? terminalSequenceFor(id) : null;
}

export function terminalSequenceFor(
  id: string,
  enhancedKeyboard = false,
  customized = false,
): string | null {
  if (!Object.hasOwn(sequences, id)) return null;
  const sequence = sequences[id as keyof typeof sequences];
  // The macOS Command line-editing actions intentionally send their control
  // bytes even in Kitty mode. Option defaults still defer to native encoding.
  return !enhancedKeyboard || sequence.enhanced || customized ? sequence.bytes : null;
}
