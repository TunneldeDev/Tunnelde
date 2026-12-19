import type { Terminal } from "@xterm/xterm";
import { terminalUsesEnhancedKeyboard } from "./terminalState";

// Only literal command names and fixed subcommands. Never expand arguments,
// enumerate the remote filesystem, or consult recorded terminal input.
const commands = [
  "cat",
  "chmod",
  "chown",
  "clear",
  "curl",
  "date",
  "diff",
  "docker",
  "docker images",
  "docker logs",
  "docker ps",
  "echo",
  "exit",
  "find",
  "git",
  "git branch",
  "git diff",
  "git log",
  "git status",
  "grep",
  "head",
  "history",
  "hostname",
  "htop",
  "journalctl",
  "kubectl",
  "kubectl get",
  "less",
  "mkdir",
  "nano",
  "netstat",
  "node",
  "npm",
  "ping",
  "pnpm",
  "printf",
  "pwd",
  "python",
  "rsync",
  "scp",
  "sed",
  "sftp",
  "ssh",
  "sudo",
  "systemctl",
  "systemctl status",
  "tail",
  "tar",
  "tmux",
  "top",
  "uname",
  "uptime",
  "vim",
  "wget",
  "which",
  "whoami",
];

export interface CommandSuggestion {
  command: string;
  suffix: string;
  column: number;
  row: number;
}

function liveLine(terminal: Terminal) {
  const buffer = terminal.buffer.active;
  const modes = terminal.modes;
  if (
    buffer.type !== "normal" ||
    buffer.viewportY !== buffer.baseY ||
    terminal.hasSelection() ||
    terminalUsesEnhancedKeyboard(terminal) ||
    modes.mouseTrackingMode !== "none" ||
    modes.win32InputMode ||
    modes.synchronizedOutputMode ||
    !modes.showCursor
  )
    return;

  const row = buffer.cursorY;
  const column = buffer.cursorX;
  const line = buffer.getLine(buffer.baseY + row);
  // Readline may erase a character with BS, space, BS. xterm retains the
  // explicit blank cell after the cursor even with trimRight enabled.
  if (
    !line ||
    line.isWrapped ||
    column >= terminal.cols ||
    /[^ ]/.test(line.translateToString(true, column))
  )
    return;
  return { row, column, line };
}

// Start only at a recognizable, empty prompt. In particular, a colon, a
// continuation prompt or an arbitrary trailing space is insufficient.
function emptyPrompt(text: string) {
  return (
    /^(?:\S*|\[[^\]]+\])[$#%❯] $/.test(text) ||
    /^\S+@\S+ [^%]+ % $/.test(text) ||
    /^PS [A-Za-z]:\\[^>]*> $/.test(text)
  );
}

/** Keep only a position and a reference into the built-in vocabulary. xterm
 * fires onKey just before onData for keys, but not paste, IME commits or API
 * input. The latter invalidate the match even if they contain a single letter. */
export function bindTerminalSuggestions(
  terminal: Terminal,
  element: HTMLElement,
  available: () => boolean,
  display: (value: CommandSuggestion | null) => void,
) {
  let match: { command: string; length: number; column: number; row: number } | undefined;
  let keyboardInput = false;
  let composing = false;
  let preview: CommandSuggestion | null = null;
  const hide = () => {
    if (preview) display(null);
    preview = null;
  };
  const clear = () => {
    match = undefined;
    keyboardInput = false;
    hide();
  };
  const startComposition = () => {
    composing = true;
    clear();
  };
  const endComposition = () => {
    composing = false;
    clear();
  };

  const keyListener = terminal.onKey(({ key, domEvent }) => {
    hide();
    if (
      composing ||
      domEvent.isComposing ||
      domEvent.keyCode === 229 ||
      domEvent.ctrlKey ||
      domEvent.metaKey ||
      domEvent.altKey ||
      domEvent.getModifierState("AltGraph") ||
      !available()
    )
      return clear();

    if (key === "\x7f" || key === "\b") {
      if (!match || match.length <= 1) return clear();
      match.length--;
      const prefix = match.command.slice(0, match.length);
      match.command = commands.find((entry) => entry.startsWith(prefix))!;
    } else {
      if (!/^[a-z ]$/.test(key)) return clear();
      if (!match) {
        const cursor = liveLine(terminal);
        if (!cursor || !emptyPrompt(cursor.line.translateToString(false, 0, cursor.column)))
          return clear();
        match = { row: cursor.row, column: cursor.column, length: 0, command: "" };
      }
      const prefix = match.command.slice(0, match.length) + key;
      const command = commands.find((entry) => entry.startsWith(prefix));
      if (!command) return clear();
      match.command = command;
      match.length++;
    }
    keyboardInput = true;
  });
  const dataListener = terminal.onData(() => {
    if (!keyboardInput) clear();
    keyboardInput = false;
  });

  const candidate = (): CommandSuggestion | null => {
    if (!match || composing || !available()) return null;
    const cursor = liveLine(terminal);
    const { command, length, column, row } = match;
    if (
      !cursor ||
      cursor.row !== row ||
      cursor.column < column ||
      cursor.column > column + length ||
      !emptyPrompt(cursor.line.translateToString(false, 0, column))
    ) {
      clear();
      return null;
    }
    const echoed = cursor.column - column;
    for (let index = 0; index < echoed; index++) {
      const cell = cursor.line.getCell(column + index);
      if (!cell || cell.isInvisible() || cell.getChars() !== command[index]) {
        clear();
        return null;
      }
    }
    // A packet may end in the middle of an echo. A previously visible
    // command that retreats without a local key is a shell edit instead.
    if (echoed !== length && preview) clear();
    if (echoed !== length || length < 2 || command.length === length || command[length - 1] === " ")
      return null;
    return { command, suffix: command.slice(length), row, column };
  };

  const listeners = [
    keyListener,
    dataListener,
    terminal.onWriteParsed(() => {
      if (!match) return;
      const next = candidate();
      if (!next) return hide();
      preview = next;
      display(next);
    }),
    terminal.onResize(clear),
    terminal.onScroll(clear),
    terminal.onSelectionChange(clear),
    terminal.buffer.onBufferChange(clear),
  ];
  element.addEventListener("compositionstart", startComposition, true);
  element.addEventListener("compositionend", endComposition, true);
  element.addEventListener("focusout", clear);
  element.addEventListener("pointerdown", clear, true);
  return {
    clear,
    accept(event: KeyboardEvent, visible: CommandSuggestion | null) {
      if (
        event.type !== "keydown" ||
        event.key !== "Tab" ||
        event.defaultPrevented ||
        event.repeat ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.getModifierState("AltGraph") ||
        !preview ||
        preview !== visible
      )
        return false;
      const next = candidate();
      clear();
      if (!next || !/^[a-z]+$/.test(next.suffix)) return false;
      event.preventDefault();
      event.stopPropagation();
      terminal.input(next.suffix, true);
      return true;
    },
    dispose() {
      for (const listener of listeners) listener.dispose();
      element.removeEventListener("compositionstart", startComposition, true);
      element.removeEventListener("compositionend", endComposition, true);
      element.removeEventListener("focusout", clear);
      element.removeEventListener("pointerdown", clear, true);
      clear();
    },
  };
}
