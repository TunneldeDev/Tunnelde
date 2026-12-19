import type { Terminal } from "@xterm/xterm";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { bindTerminalSuggestions, type CommandSuggestion } from "../runtime/terminalSuggestions";
import "./terminalCommandSuggestion.css";

export function TerminalCommandSuggestion({
  terminal,
  controlsRef,
  checkpointing,
}: {
  terminal: Terminal;
  controlsRef: RefObject<{ accept(event: KeyboardEvent): boolean; clear(): void } | null>;
  checkpointing: RefObject<boolean>;
}) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<CommandSuggestion | null>(null);
  const visible = useRef<CommandSuggestion | null>(null);
  const cell = terminal.dimensions?.css.cell;
  const shown = cell?.width && cell.height ? preview : null;

  // Only a committed preview can own Tab, even if output and a key arrive
  // before React paints the next suggestion.
  useLayoutEffect(() => {
    visible.current = shown;
  }, [shown]);

  useLayoutEffect(() => {
    const element = terminal.element;
    if (!element) return;
    const binding = bindTerminalSuggestions(
      terminal,
      element,
      () => !checkpointing.current,
      setPreview,
    );
    controlsRef.current = {
      accept: (event) => binding.accept(event, visible.current),
      clear: binding.clear,
    };
    return () => {
      controlsRef.current = null;
      binding.dispose();
    };
  }, [terminal, controlsRef, checkpointing]);

  if (!shown || !cell) return null;
  const top = shown.row < terminal.rows / 2;
  return (
    <div
      className="terminal-command-suggestion"
      role="status"
      aria-label={t("terminal.commandSuggestion", { command: shown.command })}
      style={{
        left: `clamp(0px, ${shown.column * cell.width}px, 100% - 24ch)`,
        top: (shown.row + (top ? 1 : 0)) * cell.height,
        transform: top ? "translateY(3px)" : "translateY(calc(-100% - 3px))",
      }}
    >
      <code>
        {shown.command.slice(0, -shown.suffix.length)}
        <strong>{shown.suffix}</strong>
      </code>
      <kbd>Tab</kbd>
    </div>
  );
}
