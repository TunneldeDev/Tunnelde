import {
  bindShortcutProvider,
  consumeShortcutRelease,
  dispatchShortcuts,
  executeShortcutCandidates,
  scopedShortcutCandidates,
} from "@/lib/keyboard/routing";
import type { Terminal } from "@xterm/xterm";
import type { TerminalViewServices } from "./terminalViewServices";

import { isMacKeyboard } from "@/lib/keyboard/registry";
import { terminalWindowTabCommands } from "@/lib/keyboard/tabNavigation";
import type { RefObject } from "react";
import {
  terminalBindingCustomized,
  terminalCopyAllowed,
  terminalSequenceFor,
  terminalShortcutIds,
} from "./terminalKeyboard";
import { terminalUsesEnhancedKeyboard } from "./terminalState";

export function bindTerminalKeys({
  instance,
  element,
  serviceRef,
  checkpointingRef,
  copy,
  paste,
  acceptSuggestion,
  isDisposed,
  isEnded,
}: {
  instance: Terminal;
  element: HTMLElement;
  serviceRef: RefObject<TerminalViewServices>;
  checkpointingRef: RefObject<boolean>;
  copy: () => void;
  paste: () => void;
  acceptSuggestion: (event: KeyboardEvent) => boolean;
  isDisposed: () => boolean;
  isEnded: () => boolean;
}) {
  const mac = isMacKeyboard();
  const terminalCandidates = (event: KeyboardEvent) =>
    scopedShortcutCandidates(
      event,
      terminalShortcutIds,
      (id) => {
        if (isDisposed()) return false;
        if (id === "terminal.selectAll") {
          instance.selectAll();
          return true;
        }
        if (id === "terminal.copy") {
          if (
            !terminalCopyAllowed(
              event,
              mac,
              instance.hasSelection(),
              instance.modes?.mouseTrackingMode !== "none",
            )
          )
            return false;
          copy();
          return true;
        }
        if (isEnded() || checkpointingRef.current) return false;
        if (id === "terminal.paste") {
          const view = serviceRef.current;
          if (
            view.native &&
            view.settings.read().terminalEnhancedClipboard &&
            (!event.isTrusted || event.repeat)
          )
            return true;
          paste();
          return true;
        }
        const settings = serviceRef.current.settings.read();
        const customized = terminalBindingCustomized(event, id, settings);
        const sequence = terminalSequenceFor(
          id,
          terminalUsesEnhancedKeyboard(instance),
          customized,
        );
        if (sequence === null) return false;
        instance.input(sequence, true);
        return true;
      },
      serviceRef.current.isolatedShortcuts
        ? serviceRef.current.settings.read().keyboardShortcuts
        : undefined,
    );
  const routed = new WeakMap<KeyboardEvent, ReturnType<typeof executeShortcutCandidates>>();
  const routeScoped = (event: KeyboardEvent) => {
    const previous = routed.get(event);
    if (previous) return previous;
    const { runTabCommand, settings } = serviceRef.current;
    const { keyboardShortcuts, shortcutRules } = settings.read();
    const result =
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      serviceRef.current.dialogOpen()
        ? { handled: false, consumed: false }
        : runTabCommand && event.target instanceof Element
          ? dispatchShortcuts(event, true, {
              keyboardShortcuts,
              shortcutRules,
              workbench: { ids: terminalWindowTabCommands, run: runTabCommand },
            })
          : executeShortcutCandidates(event, terminalCandidates(event), shortcutRules);
    routed.set(event, result);
    return result;
  };
  const unregisterShortcuts = bindShortcutProvider(
    element,
    terminalCandidates,
    serviceRef.current.isolatedShortcuts ? routeScoped : undefined,
  );
  const imeEnterPresses = new Set<string>();
  instance.attachCustomKeyEventHandler((event) => {
    if (isDisposed() || isEnded() || checkpointingRef.current || event.defaultPrevented)
      return false;
    if (event.key === "Enter" || event.code === "Enter" || event.code === "NumpadEnter") {
      const key = event.code || event.key;
      if (event.type === "keydown") {
        if (event.keyCode === 229) {
          imeEnterPresses.add(key);
          // Keep xterm's composition/direct-commit handling for this down.
          return true;
        }
        if (!event.repeat) imeEnterPresses.delete(key);
      }
      if (imeEnterPresses.has(key)) {
        if (event.type === "keyup") imeEnterPresses.delete(key);
        // WebKit can release an IME Enter as keyCode 13 after its 229 down.
        return false;
      }
    }
    if (consumeShortcutRelease(event)) {
      event.preventDefault();
      return false;
    }
    if (
      event.type !== "keydown" ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.getModifierState("AltGraph")
    )
      return true;
    const { runTabCommand, settings } = serviceRef.current;
    const { keyboardShortcuts, shortcutRules } = settings.read();
    const result = serviceRef.current.isolatedShortcuts
      ? routeScoped(event)
      : event.target instanceof Element
        ? runTabCommand
          ? dispatchShortcuts(event, true, {
              keyboardShortcuts,
              shortcutRules,
              workbench: { ids: terminalWindowTabCommands, run: runTabCommand },
            })
          : dispatchShortcuts(event)
        : executeShortcutCandidates(event, terminalCandidates(event), shortcutRules);
    if (!result.handled && acceptSuggestion(event)) return false;
    return !result.consumed;
  });

  return unregisterShortcuts;
}
