import { matchesCommand, type ShortcutOverrides } from "@/lib/keyboard/registry";

const sequences = {
  "terminal.lineStart": { bytes: "\x01", enhanced: true },
  "terminal.lineEnd": { bytes: "\x05", enhanced: true },
  "terminal.wordLeft": { bytes: "\x1bb", enhanced: false },
  "terminal.wordRight": { bytes: "\x1bf", enhanced: false },
  "terminal.deleteLineStart": { bytes: "\x15", enhanced: true },
  "terminal.deleteLineEnd": { bytes: "\x0b", enhanced: true },
} as const;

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
