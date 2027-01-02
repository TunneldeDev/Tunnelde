import type { UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import type { TerminalViewServices } from "./terminalViewServices";

import { presentError } from "@/lib/api/errors";
import { reportError } from "@/lib/diagnostics";
import type { TerminalBridge } from "@/lib/extensions/terminal/bridge";
import { createTerminalBridge } from "@/lib/extensions/terminal/bridge";
import { consumeInput, type CommandCapture } from "@/lib/session/terminalInput";
import { decodeBase64 } from "@/lib/text/base64";
import { toast } from "@/store/ui/toasts";
import type { TFunction } from "i18next";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { bindTerminalPaste } from "./enhancedClipboard";
import { bindTerminalClipboard } from "./terminalClipboard";
import { createTerminalInputWriter } from "./terminalInputWriter";
import { createTerminalOutputDecoder } from "./terminalOutput";
import {
  bindTerminalSettings,
  terminalOptions,
  waitForCurrentTerminalFont,
} from "./terminalRuntime";
import { captureTerminalState, restoreTerminalState } from "./terminalState";
export function useTerminalSession({
  containerRef,
  sessionId,
  setBridge,
  serviceRef,
  setClosed,
  checkpointingRef,
  captureRef,
  terminalRef,
  fitRef,
  fit,
  activeRef,
  t,
  clipboardRef,
  focus,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  sessionId: string;
  setBridge: Dispatch<SetStateAction<TerminalBridge | null>>;
  serviceRef: RefObject<TerminalViewServices>;
  setClosed: Dispatch<SetStateAction<boolean>>;
  checkpointingRef: RefObject<boolean>;
  captureRef: RefObject<CommandCapture>;
  terminalRef: RefObject<Terminal | null>;
  fitRef: RefObject<FitAddon | null>;
  fit: () => void;
  activeRef: RefObject<boolean>;
  t: TFunction;
  clipboardRef: RefObject<{
    copy: () => void;
    copyAndClear: () => void;
    paste: () => void;
    invalidatePaste: () => void;
    selectAll: () => void;
    hasSelection: () => boolean;
    canPaste: () => boolean;
  } | null>;
  focus: () => void;
}) {
  const [ready, setReady] = useState<{ sessionId: string; instance: Terminal } | null>(null);
  const suggestions = useRef<{
    accept: (event: KeyboardEvent) => boolean;
    clear: () => void;
  } | null>(null);
  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }

    let unregisterShortcuts: (() => void) | undefined;
    const terminalBridge = createTerminalBridge(sessionId, (error) =>
      reportError("plugins.frontend", "terminal.subscription", error),
    );
    setBridge(terminalBridge);
    let detachBridge: (() => void) | undefined;
    let disposed = false;
    let ended = serviceRef.current.closed ?? false;
    let registrationFailed = false;
    setClosed(ended);
    if (ended) terminalBridge.update({ status: "closed" });
    let terminal: Terminal | null = null;
    let addon: FitAddon | null = null;
    let runtime: ReturnType<typeof bindTerminalSettings> | null = null;
    let dataListener: { dispose: () => void } | null = null;
    let selectionListener: { dispose: () => void } | null = null;
    let applicationClipboard: { dispose: () => void } | null = null;
    let pasteBinding: ReturnType<typeof bindTerminalPaste> | undefined;
    let selectionTimer: number | undefined;
    let copiedSelection = "";
    const subscriptions: UnlistenFn[] = [];
    const pending: string[] = [];
    let decodeOutput = createTerminalOutputDecoder();
    let sequence = 0;
    let unregisterCheckpoint: (() => void) | undefined;
    const sequenceWaiters = new Set<() => void>();
    const waitForSequence = (target: number) =>
      new Promise<void>((resolve, reject) => {
        if (sequence >= target) return resolve();
        const timer = window.setTimeout(() => {
          sequenceWaiters.delete(check);
          reject(new Error("terminal.checkpointBusy"));
        }, 2000);
        const check = () => {
          if (sequence < target && !disposed && !ended) return;
          window.clearTimeout(timer);
          sequenceWaiters.delete(check);
          if (disposed) reject(new Error("terminal.checkpointBusy"));
          else resolve();
        };
        sequenceWaiters.add(check);
      });
    const write = (chunk: Uint8Array) => {
      if (disposed) {
        return;
      }
      // Native streaming decode also avoids xterm's partial UTF-8 continuation
      // bug, which can drop a ZWJ when a packet ends in a 0x80 byte.
      const text = decodeOutput(chunk);
      if (!text) return;
      if (terminal) {
        terminal.write(text);
      } else {
        pending.push(text);
      }
    };
    let observer: ResizeObserver | null = null;
    let observedSize: { width: number; height: number } | null = null;
    const inputWriter = createTerminalInputWriter(
      (data) => serviceRef.current.io.sshWrite(sessionId, data),
      (error) => {
        ended = true;
        terminalBridge.update({ status: "closed" });
        setClosed(true);
        toast(presentError(error), "error");
      },
    );

    const start = async () => {
      await waitForCurrentTerminalFont(() => disposed, serviceRef.current.settings);
      if (disposed) {
        return;
      }

      // Preferences may change while the first font is still loading.
      const settings = serviceRef.current.settings.read();
      const checkpoint = serviceRef.current.checkpoints.take(sessionId);
      if (checkpoint) {
        checkpointingRef.current = true;
        sequence = checkpoint.sequence;
        decodeOutput = createTerminalOutputDecoder(checkpoint.decoder);
        captureRef.current = checkpoint.input;
      }
      const instance = new Terminal({
        ...terminalOptions(settings),
        ...(checkpoint ? { cols: checkpoint.cols, rows: checkpoint.rows } : {}),
      });
      terminal = instance;
      addon = new FitAddon();
      instance.loadAddon(addon);
      instance.open(element);
      terminalRef.current = instance;
      fitRef.current = addon;
      runtime = bindTerminalSettings(instance, fit, { source: serviceRef.current.settings });
      const serializer = new SerializeAddon();
      instance.loadAddon(serializer);
      if (checkpoint) {
        await new Promise<void>((resolve) => instance.write(checkpoint.data, resolve));
        if (disposed) return;
        restoreTerminalState(instance, checkpoint.state);
        if (checkpoint.decoder.control) {
          await new Promise<void>((resolve) => instance.write(checkpoint.decoder.control, resolve));
          if (disposed) return;
        }
        instance.scrollToLine(checkpoint.viewportY);
        checkpointingRef.current = false;
      }
      const snapshot = () => ({
        sequence,
        cols: instance.cols,
        rows: instance.rows,
        viewportY: instance.buffer.active.viewportY,
        data: serializer.serialize(),
        decoder: decodeOutput.checkpoint(),
        state: captureTerminalState(instance),
        input: { ...captureRef.current },
      });
      unregisterCheckpoint = serviceRef.current.checkpoints.register(sessionId, {
        // Best-effort background saves must never detach or suppress keystrokes.
        // Capture synchronously at a parser barrier only if no newer packet has
        // advanced the decoder beyond that barrier; otherwise skip this save.
        snapshot: () =>
          new Promise((resolve, reject) => {
            const target = sequence;
            const timer = window.setTimeout(
              () => reject(new Error("terminal.checkpointBusy")),
              2000,
            );
            instance.write("", () => {
              window.clearTimeout(timer);
              try {
                if (disposed || checkpointingRef.current || sequence !== target)
                  throw new Error("terminal.checkpointBusy");
                resolve(snapshot());
              } catch (error) {
                reject(error);
              }
            });
          }),
        prepare: async () => {
          checkpointingRef.current = true;
          pasteBinding?.invalidate();
          suggestions.current?.clear();
          terminalBridge.update({ status: "suspended" });
          await inputWriter.drain();
          const barrier = ended ? sequence : await serviceRef.current.io.sshDetach(sessionId);
          await waitForSequence(barrier);
          // write callbacks run after xterm has parsed every preceding packet.
          await new Promise<void>((resolve, reject) => {
            const timer = window.setTimeout(
              () => reject(new Error("terminal.checkpointBusy")),
              2000,
            );
            instance.write("", () => {
              window.clearTimeout(timer);
              resolve();
            });
          });
          if (disposed) throw new Error("terminal.checkpointBusy");
          return snapshot();
        },
        resume: async () => {
          if (disposed) return;
          // Keep input/resize frozen until stream reattachment succeeds. A
          // failed rollback must not let users type blindly into a detached PTY.
          if (!ended) await serviceRef.current.io.sshAttach(sessionId);
          if (disposed) return;
          checkpointingRef.current = false;
          terminalBridge.update({ status: ended ? "closed" : "ready" });
          runtime?.requestLayout();
        },
      });
      const writeClipboard = (text: string) =>
        serviceRef.current.native
          ? serviceRef.current.io.clipboardWriteText(text)
          : navigator.clipboard.writeText(text);
      applicationClipboard = bindTerminalClipboard(
        instance,
        element,
        () =>
          !ended &&
          activeRef.current &&
          serviceRef.current.settings.read().terminalApplicationClipboard,
        writeClipboard,
        () => toast(t("menu.copyFailed"), "error"),
      );
      const copy = () => {
        if (!disposed && instance.hasSelection()) {
          serviceRef.current.copy(instance.getSelection());
          instance.focus();
        }
      };
      pasteBinding = bindTerminalPaste({
        terminal: instance,
        element,
        sessionId,
        t,
        services: () => serviceRef.current,
        live: () => !disposed && !ended && !checkpointingRef.current,
        active: () => activeRef.current,
      });
      const { paste } = pasteBinding;
      clipboardRef.current = {
        copy,
        copyAndClear: () => {
          copy();
          if (!disposed) instance.clearSelection();
        },
        paste,
        invalidatePaste: pasteBinding.invalidate,
        selectAll: () => {
          if (!disposed) {
            instance.selectAll();
            instance.focus();
          }
        },
        hasSelection: () => !disposed && instance.hasSelection(),
        canPaste: () => !disposed && !ended,
      };
      selectionListener = instance.onSelectionChange(() => {
        // A TUI redraw may clear the selection immediately after mouse release.
        // Keep the text captured at selection time, rather than reading it after the delay.
        const text = instance.getSelection();
        if (!text) {
          copiedSelection = "";
          return;
        }
        window.clearTimeout(selectionTimer);
        if (!serviceRef.current.settings.read().terminalCopyOnSelect) return;
        selectionTimer = window.setTimeout(() => {
          if (disposed || !serviceRef.current.settings.read().terminalCopyOnSelect) return;
          if (text === copiedSelection) return;
          copiedSelection = text;
          // Selection changes must not steal focus or flood success notifications.
          void writeClipboard(text).catch(() => {
            if (disposed) return;
            if (copiedSelection === text) copiedSelection = "";
            toast(t("menu.copyFailed"), "error");
          });
        }, 150);
      });
      unregisterShortcuts = bindTerminalKeys({
        instance,
        element,
        serviceRef,
        checkpointingRef,
        copy,
        paste,
        acceptSuggestion: (event) =>
          activeRef.current &&
          serviceRef.current.settings.read().terminalCommandSuggestions &&
          !serviceRef.current.dialogOpen() &&
          !!suggestions.current?.accept(event),
        isDisposed: () => disposed,
        isEnded: () => ended,
      });
      fit();
      instance.refresh(0, Math.max(0, instance.rows - 1));
      focus();

      // Replay whatever arrived while the webfont was loading.
      for (const chunk of pending.splice(0)) {
        instance.write(chunk);
      }

      dataListener = instance.onData((data) => {
        if (!serviceRef.current.native || disposed || ended || checkpointingRef.current) {
          return;
        }
        pasteBinding?.invalidate();
        inputWriter.push(data);

        // Raw terminal input includes password prompts and program responses.
        // Capturing it requires an explicit user opt-in, separate from SSH I/O.
        if (!serviceRef.current.settings.read().recordTerminalHistory) {
          captureRef.current = { text: "", escape: 0 };
          return;
        }
        const result = consumeInput(captureRef.current, data);
        captureRef.current = result.state;
        for (const command of result.commands) {
          if (command.startsWith(" ")) {
            continue;
          }
          const hostId = serviceRef.current.session?.hostId;
          if (hostId) {
            void serviceRef.current.recordCommand(hostId, command).catch(() => undefined);
          }
        }
      });
      detachBridge = terminalBridge.attach(instance);
      setReady({ sessionId, instance });
    };

    const started = start();

    // Listeners precede attach; restored screen/modes must precede new output.
    if (serviceRef.current.native) {
      const retain = (unlisten: UnlistenFn) => {
        if (disposed || registrationFailed) {
          unlisten();
        } else {
          subscriptions.push(unlisten);
        }
      };
      const fail = (error: unknown) => {
        if (disposed || registrationFailed) {
          return;
        }
        registrationFailed = true;
        serviceRef.current.failed?.(error);
        ended = true;
        terminalBridge.update({ status: "closed" });
        setClosed(true);
        subscriptions.splice(0).forEach((unlisten) => unlisten());
        const message = presentError(error);
        toast(message, "error");
        write(new TextEncoder().encode(`\r\n[${message}]\r\n`));
        // Keep the failed terminal visible, but release its remote PTY.
        if (serviceRef.current.releaseOnFailure)
          void serviceRef.current.io.sshDisconnect(sessionId).catch(() => undefined);
      };
      const dataReady = serviceRef.current.events
        .onSshData((payload) => {
          if (!disposed && payload.sessionId === sessionId) {
            if (payload.sequence <= sequence) return;
            write(decodeBase64(payload.data));
            sequence = payload.sequence ?? sequence + 1;
            sequenceWaiters.forEach((check) => check());
          }
        })
        .then(retain)
        .catch((error: unknown) => {
          fail(error);
          throw error;
        });

      const closedReady = serviceRef.current.events
        .onSshClosed((payload) => {
          if (disposed || payload.sessionId !== sessionId) {
            return;
          }
          ended = true;
          terminalBridge.update({ status: "closed" });
          sequenceWaiters.forEach((check) => check());
          setClosed(true);
          write(new TextEncoder().encode(`\r\n\x1b[38;5;245m[${t("ssh.closed")}]\x1b[0m\r\n`));
        })
        .then(retain)
        .catch((error: unknown) => {
          fail(error);
          throw error;
        });
      void Promise.all([dataReady, closedReady, started])
        .then(async () => {
          if (!disposed && !registrationFailed) {
            serviceRef.current.rendered?.();
          }
          if (!disposed && !registrationFailed && !ended) {
            await serviceRef.current.io.sshAttach(sessionId);
            if (!disposed) terminalBridge.update({ status: ended ? "closed" : "ready" });
          }
        })
        .catch(fail);
    }

    // The header reflows in this paint. Fit the grid now as well; another
    // animation frame would leave the old grid beneath the resized header.
    // Observe the CSS-sized surface, not the xterm screen that fit() resizes.
    observer = new ResizeObserver(() => {
      const size = { width: element.clientWidth, height: element.clientHeight };
      if (observedSize?.width === size.width && observedSize.height === size.height) return;
      observedSize = size;
      fit();
    });
    observer.observe(element);

    // Late font swaps change glyph widths; re-measure once they settle.
    void document.fonts?.ready.then(() => {
      if (!disposed && terminal) {
        runtime?.requestLayout();
      }
    });

    void started.catch((error) => {
      if (!disposed) {
        serviceRef.current.failed?.(error);
        toast(presentError(error), "error");
      }
    });
    if (!serviceRef.current.native)
      void started.then(
        () => {
          if (!disposed) {
            serviceRef.current.rendered?.();
            terminalBridge.update({ status: "ready" });
          }
        },
        () => terminalBridge.update({ status: "closed" }),
      );

    return () => {
      disposed = true;
      inputWriter.dispose();
      unregisterShortcuts?.();
      checkpointingRef.current = false;
      unregisterCheckpoint?.();
      sequenceWaiters.forEach((check) => check());
      observer?.disconnect();
      subscriptions.forEach((unlisten) => unlisten());
      dataListener?.dispose();
      selectionListener?.dispose();
      applicationClipboard?.dispose();
      pasteBinding?.dispose();
      window.clearTimeout(selectionTimer);
      runtime?.dispose();
      detachBridge?.();
      terminalBridge.dispose();
      terminal?.dispose();
      terminalRef.current = null;
      fitRef.current = null;
      clipboardRef.current = null;
      pending.length = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
  return { instance: ready?.sessionId === sessionId ? ready.instance : null, suggestions };
}

import { bindTerminalKeys } from "./terminalKeyBindings";
