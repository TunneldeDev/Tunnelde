import type { Terminal } from "@xterm/xterm";
import { terminalUsesEnhancedKeyboard } from "./terminalState";
import { isSuggestionCommand } from "./terminalSuggestionHistory";

const MAX_SUGGESTIONS = 8;

const builtins = [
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
  "git add",
  "git branch",
  "git checkout",
  "git cherry-pick",
  "git clone",
  "git commit",
  "git diff",
  "git fetch",
  "git log",
  "git merge",
  "git pull",
  "git push",
  "git rebase",
  "git restore",
  "git status",
  "git stash",
  "git switch",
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

function suggestions(prefix: string, history: readonly string[]) {
  const matches = new Set<string>();
  for (const value of [...history, ...builtins]) {
    if (!value.startsWith(prefix) || !isSuggestionCommand(value)) continue;
    // Scan from the beginning so spaces in quoted/escaped arguments stay in
    // their token. Never insert the rest of a historical command in one Tab.
    let quote = "";
    let escaped = false;
    let end = 0;
    for (; end < value.length; end++) {
      const char = value.charAt(end);
      if (escaped) escaped = false;
      else if (char === "\\" && quote !== "'") escaped = true;
      else if (quote) {
        if (char === quote) quote = "";
      } else if (char === "'" || char === '"') quote = char;
      else if (/[ ;|&<>]/.test(char) && end >= prefix.length) break;
    }
    if (end > prefix.length) matches.add(value.slice(0, end));
    if (matches.size === MAX_SUGGESTIONS) break;
  }
  return [...matches];
}

export interface CommandSuggestion {
  command: string;
  candidates: string[];
  prefix: string;
  suffix: string;
  column: number;
  row: number;
}

function liveLine(terminal: Terminal, pendingErase = false) {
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
    (!pendingErase && /[^ ]/.test(line.translateToString(true, column)))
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

/** Keep only the locally typed, echoed prompt input and its position.
 * xterm fires onKey just before onData for keys, but not paste, IME commits or
 * API input. The latter invalidate the match even when they contain one letter. */
export function bindTerminalSuggestions(
  terminal: Terminal,
  element: HTMLElement,
  available: () => boolean,
  display: (value: CommandSuggestion | null) => void,
) {
  let history: readonly string[] = [];
  let match: { text: string; column: number; row: number; pending: string[] } | undefined;
  let keyboardInput = false;
  let composing = false;
  let preview: CommandSuggestion | null = null;
  let selected: string | undefined;
  const hide = () => {
    if (preview) display(null);
    preview = null;
  };
  const clear = () => {
    match = undefined;
    selected = undefined;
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
    selected = undefined;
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
      if (!match) return clear();
      // Older input can still be on screen while SSH catches up with deletion.
      // Keep locally produced states until the final input is fully echoed.
      const previous = match.text;
      if (previous && !match.pending.some((text) => text.startsWith(previous)))
        match.pending = [...match.pending.slice(-159), previous];
      match.text = match.text.slice(0, -1);
    } else {
      if (!/^[ -~]$/.test(key)) return clear();
      if (!match) {
        const cursor = liveLine(terminal);
        if (!cursor || !emptyPrompt(cursor.line.translateToString(false, 0, cursor.column)))
          return clear();
        match = { row: cursor.row, column: cursor.column, text: "", pending: [] };
      }
      match.text += key;
      if (match.text.length > 160) return clear();
    }
    keyboardInput = true;
  });
  const dataListener = terminal.onData(() => {
    if (!keyboardInput) clear();
    keyboardInput = false;
  });

  const candidate = (): CommandSuggestion | null => {
    if (!match || composing || !available()) return null;
    const cursor = liveLine(terminal, match.pending.length > 0);
    const { text, column, row } = match;
    const length = text.length;
    if (
      !cursor ||
      cursor.row !== row ||
      cursor.column < column ||
      !emptyPrompt(cursor.line.translateToString(false, 0, column))
    ) {
      clear();
      return null;
    }
    const echoed = cursor.column - column;
    let echoedText = "";
    for (let index = 0; index < echoed; index++) {
      const cell = cursor.line.getCell(column + index);
      if (!cell || cell.isInvisible() || !/^[ -~]$/.test(cell.getChars())) {
        clear();
        return null;
      }
      echoedText += cell.getChars();
    }
    const trailingInput = /[^ ]/.test(cursor.line.translateToString(true, cursor.column));
    if (echoedText !== text || trailingInput) {
      const rendered = cursor.line.translateToString(true, column).trimEnd();
      const pendingErase = match.pending.some(
        (pending) => echoed <= pending.length && pending.startsWith(rendered),
      );
      if (preview || (!pendingErase && (trailingInput || !text.startsWith(echoedText)))) clear();
      return null;
    }
    match.pending = [];
    if (length < 2) return null;
    const prefix = text;
    const candidates = suggestions(prefix, history);
    const chosen = selected && candidates.includes(selected) ? selected : candidates[0];
    if (!chosen) return null;
    return { command: chosen, candidates, prefix, suffix: chosen.slice(length), row, column };
  };

  const refresh = () => {
    if (!match) return;
    const next = candidate();
    if (!next) return hide();
    preview = next;
    display(next);
  };
  const listeners = [
    keyListener,
    dataListener,
    terminal.onWriteParsed(refresh),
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
    setHistory(commands: readonly string[]) {
      history = commands;
      refresh();
    },
    accept(event: KeyboardEvent, visible: CommandSuggestion | null) {
      if (
        event.type !== "keydown" ||
        !["Tab", "ArrowUp", "ArrowDown", "Escape"].includes(event.key) ||
        event.defaultPrevented ||
        (event.repeat && event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.getModifierState("AltGraph") ||
        !preview ||
        !visible ||
        (event.key === "Tab"
          ? preview !== visible
          : preview.prefix !== visible.prefix ||
            preview.row !== visible.row ||
            preview.column !== visible.column)
      )
        return false;
      const next = candidate();
      if (!next || !isSuggestionCommand(next.command)) {
        clear();
        return false;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const direction = event.key === "ArrowDown" ? 1 : -1;
        const index = next.candidates.indexOf(next.command);
        selected =
          next.candidates[(index + direction + next.candidates.length) % next.candidates.length];
        refresh();
      } else {
        clear();
        if (event.key === "Tab") {
          terminal.input(next.suffix, true);
          match = { text: next.command, column: next.column, row: next.row, pending: [] };
        }
      }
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
