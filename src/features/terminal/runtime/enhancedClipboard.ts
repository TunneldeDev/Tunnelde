import type { Terminal } from "@xterm/xterm";
import type { TFunction } from "i18next";
import type { TerminalPaste } from "@/lib/api/types";
import { toast, useToasts } from "@/store/ui/toasts";
import type { TerminalViewServices } from "./terminalViewServices";

/** Leave simple paths recognizable by terminal agents. Shell metacharacters
 * in a configured directory must remain part of a single POSIX argument. */
export function pasteArguments(paths: readonly string[]): string[] {
  if (
    !paths.length ||
    paths.some((path) => !path.startsWith("/") || /[\p{Cc}\u2028\u2029]/u.test(path))
  ) {
    throw new Error("clipboard.invalidPath");
  }
  return paths.map((path) =>
    /^[/a-zA-Z0-9_.-]+$/.test(path) ? path : "'" + path.replaceAll("'", "'\"'\"'") + "'",
  );
}

/** Every batch has a unique directory. Avoid obscuring the terminal with
 * long shell-escaped lists while keeping Copy bound to every complete path. */
function destinationLabel(paths: readonly string[]) {
  const first = paths[0]!;
  const label = paths.length === 1 ? first : first.slice(0, first.lastIndexOf("/") + 1);
  const chars = [...label];
  return chars.length > 100 ? chars.slice(0, 35).join("") + "…" + chars.slice(-60).join("") : label;
}

type Binding = {
  terminal: Pick<Terminal, "paste" | "focus"> & {
    modes: Pick<Terminal["modes"], "bracketedPasteMode">;
  };
  element: HTMLElement;
  sessionId: string;
  t: TFunction;
  services: () => TerminalViewServices;
  live: () => boolean;
  active: () => boolean;
};

export function bindTerminalPaste({
  terminal,
  element,
  sessionId,
  t,
  services,
  live,
  active,
}: Binding) {
  let revision = 0;
  let disposed = false;
  let dispatched = false;
  const notices = new Map<number, string | undefined>();
  let success: string | undefined;
  const dismiss = (id?: string) => {
    if (id) useToasts.getState().dismiss(id);
  };
  const invalidate = () => {
    revision++;
  };
  const enabled = () => services().native && services().settings.read().terminalEnhancedClipboard;
  const ready = () =>
    !disposed && live() && !services().closed && !services().disconnecting && !services().staged;
  const current = () => ready() && active() && !services().dialogOpen() && enabled();
  const focusChanged = (event: FocusEvent) => {
    if (event.target instanceof Node && !element.contains(event.target)) invalidate();
  };

  const enhanced = async () => {
    if (!current() || dispatched) return;
    // Coalesce routes for the same input event, but keep later text pastes
    // available during a long upload. Native owns the per-session upload slot.
    dispatched = true;
    queueMicrotask(() => {
      dispatched = false;
    });
    const captured = revision;
    // Only listen while a paste is outstanding. Typing, leaving the terminal
    // or moving the panel must never inject a late path into a new prompt.
    window.addEventListener("blur", invalidate);
    document.addEventListener("focusin", focusChanged, true);
    const notice = window.setTimeout(() => {
      if (current() && captured === revision) {
        dismiss(success);
        success = undefined;
        notices.set(notice, useToasts.getState().push(t("terminal.enhancedClipboardUploading")));
      }
    }, 700);
    notices.set(notice, undefined);
    try {
      const result: TerminalPaste = await services().io.clipboardPasteTerminal(sessionId);
      if (disposed || !live()) return;
      const allowed = captured === revision && current();
      switch (result.kind) {
        case "text":
          if (allowed) {
            invalidate();
            terminal.paste(result.value);
            terminal.focus();
          }
          break;
        case "partial":
        case "files": {
          const args = pasteArguments(result.value);
          const path = destinationLabel(result.value);
          if (result.kind === "partial" || !allowed) {
            const partial = result.kind === "partial";
            toast(
              t(
                partial ? "terminal.enhancedClipboardPartial" : "terminal.enhancedClipboardSkipped",
                { path },
              ),
              partial ? "error" : "info",
              {
                label: t("terminal.copy"),
                onClick: () => services().copy(args.join(" ")),
              },
            );
            return;
          }
          invalidate();
          // Codex recognizes a single image path per bracketed paste. Attach
          // separators to the preceding argument so the same bytes, without
          // the paste markers, still form one shell-safe argument list.
          if (terminal.modes.bracketedPasteMode && args.length > 1) {
            args.forEach((arg, index) =>
              terminal.paste(index === args.length - 1 ? arg : arg + " "),
            );
          } else {
            terminal.paste(args.join(" "));
          }
          terminal.focus();
          // Repeated screenshots should not cover the agent's input with a
          // stack of completed uploads. Keep recovery actions independent.
          dismiss(success);
          success = useToasts
            .getState()
            .push(t("terminal.enhancedClipboardUploaded", { path }), "success");
          break;
        }
        case "busy":
          toast(t("terminal.enhancedClipboardBusy"));
          break;
        case "changed":
          toast(t("terminal.enhancedClipboardChanged"));
          break;
        case "cancelled":
          toast(t("sftp.cancelled"));
          break;
        case "limit":
          toast(t("terminal.enhancedClipboardLimit"), "error");
          break;
        case "unsupported":
          toast(t("terminal.enhancedClipboardUnsupported"), "error");
          break;
        case "unavailable":
          toast(t("terminal.pasteFailed"), "error");
          break;
      }
    } catch {
      if (ready()) toast(t("terminal.enhancedClipboardUploadFailed"), "error");
    } finally {
      window.clearTimeout(notice);
      dismiss(notices.get(notice));
      notices.delete(notice);
      if (!notices.size) {
        window.removeEventListener("blur", invalidate);
        document.removeEventListener("focusin", focusChanged, true);
      }
    }
  };

  const paste = () => {
    if (!ready()) return;
    if (enabled()) {
      void enhanced();
      return;
    }
    void (
      services().native ? services().io.clipboardReadText() : navigator.clipboard.readText()
    ).then(
      (text) => {
        if (!ready()) return;
        // Preserve xterm's newline normalization and bracketed-paste handling.
        terminal.paste(text);
        terminal.focus();
      },
      () => {
        if (ready()) toast(t("terminal.pasteFailed"), "error");
      },
    );
  };

  // OS paste menus can deliver an event without a corresponding shortcut.
  // Only a real user gesture may cause a native clipboard read and upload.
  const onPaste = (event: ClipboardEvent) => {
    if (!event.isTrusted || event.defaultPrevented || !current()) return;
    const data = event.clipboardData;
    if (!data?.files.length && !Array.from(data?.items ?? []).some((item) => item.kind === "file"))
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void enhanced();
  };
  element.addEventListener("paste", onPaste, true);
  return {
    paste,
    invalidate,
    dispose() {
      disposed = true;
      for (const [notice, progress] of notices) {
        window.clearTimeout(notice);
        dismiss(progress);
      }
      dismiss(success);
      notices.clear();
      element.removeEventListener("paste", onPaste, true);
      window.removeEventListener("blur", invalidate);
      document.removeEventListener("focusin", focusChanged, true);
    },
  };
}
