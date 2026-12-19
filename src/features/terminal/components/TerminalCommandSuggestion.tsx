import type { Terminal } from "@xterm/xterm";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { bindTerminalSuggestions, type CommandSuggestion } from "../runtime/terminalSuggestions";
import {
  watchSuggestionHistory,
  type localSuggestionHistory,
} from "../runtime/terminalSuggestionHistory";
import "./terminalCommandSuggestion.css";

export function TerminalCommandSuggestion({
  terminal,
  controlsRef,
  checkpointing,
  hostId,
  history,
}: {
  terminal: Terminal;
  controlsRef: RefObject<{ accept(event: KeyboardEvent): boolean; clear(): void } | null>;
  checkpointing: RefObject<boolean>;
  hostId: string | null;
  history: typeof localSuggestionHistory;
}) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<CommandSuggestion | null>(null);
  const visible = useRef<CommandSuggestion | null>(null);
  const first = useRef<HTMLElement>(null);
  const cell = terminal.dimensions?.css.cell;
  const shown = cell?.width && cell.height ? preview : null;

  // Only a committed preview can own Tab, even if output and a key arrive
  // before React paints the next suggestion.
  useLayoutEffect(() => {
    const command = first.current;
    if (command && command.offsetHeight > command.parentElement!.clientHeight) {
      // Don't offer to insert a command whose end is clipped on a short terminal.
      controlsRef.current?.clear();
      visible.current = null;
    } else visible.current = shown;
  }, [shown, controlsRef]);

  useLayoutEffect(() => {
    const element = terminal.element;
    if (!element) return;
    const binding = bindTerminalSuggestions(
      terminal,
      element,
      () => !checkpointing.current,
      setPreview,
    );
    const stop = hostId ? watchSuggestionHistory(history, hostId, binding.setHistory) : undefined;
    controlsRef.current = {
      accept: (event) => binding.accept(event, visible.current),
      clear: binding.clear,
    };
    return () => {
      controlsRef.current = null;
      stop?.();
      binding.dispose();
    };
  }, [terminal, controlsRef, checkpointing, hostId, history]);

  if (!shown || !cell) return null;
  const top = shown.row < terminal.rows / 2;
  const space = top ? terminal.rows - shown.row - 1 : shown.row;
  return (
    <div
      className="terminal-command-suggestion"
      role="status"
      aria-label={t("terminal.commandSuggestion", { command: shown.command })}
      style={{
        left: `clamp(0px, ${shown.column * cell.width}px, 100% - 48ch)`,
        maxHeight: Math.max(0, space * cell.height - 3),
        top: (shown.row + (top ? 1 : 0)) * cell.height,
        transform: top ? "translateY(3px)" : "translateY(calc(-100% - 3px))",
      }}
    >
      <div className="terminal-command-suggestion__list">
        {shown.candidates.map((candidate, index) => (
          <code key={candidate} ref={index === 0 ? first : undefined}>
            {shown.prefix}
            <strong>{candidate.slice(shown.prefix.length)}</strong>
          </code>
        ))}
      </div>
      <kbd>Tab</kbd>
    </div>
  );
}
