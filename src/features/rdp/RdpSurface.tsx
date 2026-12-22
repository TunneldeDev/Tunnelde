import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { rdpApi, type RdpInputRequest } from "@/lib/api/rdp";
import { presentError } from "@/lib/api/errors";
import { paintFrame, remotePoint, resizedDimension } from "./frame";
import { usePanelViewController } from "@/lib/panels/state/viewState";
import type { RdpDesktopApi } from "./windowServices";
import { fixedDesktopSize, type RdpDisplay } from "./display";
import type { RdpCursorMode } from "@/lib/api/desktopHosts";

type KeyRequest = Extract<RdpInputRequest, { kind: "key" }>;

export function RdpSurface({
  sessionId,
  generation,
  inputEpoch,
  visible,
  active,
  api = rdpApi,
  display = "window",
  customWidth = 1600,
  customHeight = 900,
  applicationShortcuts = true,
  cursorMode = "remote",
  onFocusToolbar,
  keyboardHintId,
}: {
  sessionId: string;
  generation: number;
  inputEpoch: number;
  visible: boolean;
  active: boolean;
  api?: RdpDesktopApi;
  display?: RdpDisplay;
  customWidth?: number;
  customHeight?: number;
  applicationShortcuts?: boolean;
  cursorMode?: RdpCursorMode;
  onFocusToolbar?(): void;
  keyboardHintId?: string;
}) {
  const { t } = useTranslation();
  const controller = usePanelViewController();
  const [error, setError] = useState("");
  const surface = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const keyboard = useRef<HTMLTextAreaElement>(null);
  const keys = useRef(new Map<string, KeyRequest>());
  const buttons = useRef(new Set<number>());
  const position = useRef({ x: 0, y: 0 });
  const composing = useRef(false);
  const compositionCommit = useRef<string | null>(null);
  const pointerSentAt = useRef(0);
  const queue = useRef(Promise.resolve());
  const [cursorPosition, setCursorPosition] = useState<{ left: number; top: number } | null>(null);
  const send = useCallback(
    (request: RdpInputRequest) => {
      queue.current = queue.current
        .then(() => api.input(sessionId, generation, request, inputEpoch))
        .catch((reason) => setError(presentError(reason)));
    },
    [api, generation, sessionId, inputEpoch],
  );

  const releaseButtons = useCallback(() => {
    for (const button of buttons.current)
      send({ kind: "pointerButton", button, pressed: false, ...position.current });
    buttons.current.clear();
  }, [send]);

  const release = useCallback(() => {
    for (const request of keys.current.values()) send({ ...request, pressed: false });
    keys.current.clear();
    releaseButtons();
  }, [releaseButtons, send]);

  useEffect(
    () =>
      controller?.register(
        "rdp.input",
        () => null,
        async (signal, options) => {
          if (options?.intent !== "move") return null;
          release();
          await queue.current;
          signal.throwIfAborted();
          return null;
        },
      ),
    [controller, release],
  );

  useEffect(() => {
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("blur", release);
      release();
    };
  }, [release]);

  useEffect(() => {
    if (!active) {
      release();
      keyboard.current?.blur();
    }
  }, [active, release]);

  useEffect(() => {
    if (!visible) return;
    let running = true;
    let timer = 0;
    // A remounted view always reconstructs its canvas from a complete frame.
    let revision = 0;
    const poll = async () => {
      try {
        const packet = await api.frame(sessionId, generation, revision);
        if (running && packet.byteLength && canvas.current) {
          const painted = paintFrame(canvas.current, packet);
          if (painted !== null) revision = painted;
        }
      } catch (reason) {
        if (running) setError(presentError(reason));
      }
      if (running) timer = window.setTimeout(() => void poll(), 33);
    };
    void poll();
    return () => {
      running = false;
      window.clearTimeout(timer);
    };
  }, [api, generation, sessionId, visible]);

  useEffect(() => {
    if (!visible || !surface.current) return;
    if (display !== "window") {
      send({ kind: "resize", ...fixedDesktopSize(display, customWidth, customHeight) });
      return;
    }
    let timer = 0;
    let requested = "";
    const observer = new ResizeObserver(([entry]) => {
      window.clearTimeout(timer);
      if (!entry || entry.contentRect.width < 1 || entry.contentRect.height < 1) return;
      const { width: availableWidth, height: availableHeight } = entry.contentRect;
      timer = window.setTimeout(() => {
        const width = resizedDimension(availableWidth * window.devicePixelRatio, 320, 7680);
        const height = resizedDimension(availableHeight * window.devicePixelRatio, 200, 4320);
        if (width * height > 16 * 1024 * 1024 || requested === `${width}x${height}`) return;
        requested = `${width}x${height}`;
        send({ kind: "resize", width, height });
      }, 160);
    });
    observer.observe(surface.current);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [send, visible, display, customWidth, customHeight]);

  const text = (value: string) => {
    const modifiers = [...keys.current.values()].filter((request) =>
      /^(Control|Alt|Meta|Shift)/.test(request.code),
    );
    // Text and clipboard commits already contain their final characters.
    // Release physical modifiers while injecting Unicode, then restore them.
    for (const request of modifiers) send({ ...request, pressed: false });
    const characters = Array.from(value.replace(/\r\n?/g, "\n"));
    for (let offset = 0; offset < characters.length; offset += 32)
      send({ kind: "text", text: characters.slice(offset, offset + 32).join("") });
    for (const request of modifiers) send(request);
    if (keyboard.current) keyboard.current.value = "";
  };

  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
    if (
      active &&
      visible &&
      onFocusToolbar &&
      event.key === "Home" &&
      event.ctrlKey &&
      event.altKey &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.getModifierState("AltGraph")
    ) {
      event.preventDefault();
      // Moving focus runs the existing blur handler to release held remote input.
      onFocusToolbar();
      return;
    }
    if (!applicationShortcuts && (event.ctrlKey || event.altKey || event.metaKey)) return;
    // A new physical key starts a separate edit even when the previous IME
    // commit did not emit a trailing input event in this webview.
    compositionCommit.current = null;
    if (event.key === "Dead" || event.key === "Process") return;
    // Let the webview produce its native paste event with clipboard text.
    if (event.key.toLowerCase() === "v" && (event.ctrlKey || event.metaKey) && !event.altKey)
      return;
    if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) return;
    event.preventDefault();
    const request: KeyRequest = {
      kind: "key",
      code: event.code,
      key: event.key,
      pressed: true,
      ctrl: event.ctrlKey,
      alt: event.altKey,
      meta: event.metaKey,
      shift: event.shiftKey,
    };
    keys.current.set(event.code, request);
    send(request);
  };

  const keyUp = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    const request = keys.current.get(event.code);
    if (!request) return;
    event.preventDefault();
    keys.current.delete(event.code);
    send({ ...request, pressed: false });
  };

  const pointerButton = (event: PointerEvent<HTMLCanvasElement>, pressed: boolean) => {
    if (event.button < 0 || event.button > 2) return;
    const point = remotePoint(event.currentTarget, event.clientX, event.clientY, !pressed);
    if (!point) return;
    updateRemoteCursor(event.currentTarget, event.clientX, event.clientY);
    event.preventDefault();
    position.current = point;
    if (pressed) {
      buttons.current.add(event.button);
      event.currentTarget.setPointerCapture(event.pointerId);
      keyboard.current?.focus({ preventScroll: true });
    } else {
      buttons.current.delete(event.button);
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId);
    }
    send({ kind: "pointerButton", button: event.button, pressed, ...point });
  };

  const updateRemoteCursor = (element: HTMLCanvasElement, clientX: number, clientY: number) => {
    const bounds = element.getBoundingClientRect();
    const parent = surface.current?.getBoundingClientRect();
    if (!parent || !bounds.width || !bounds.height) return;
    setCursorPosition({ left: clientX - parent.left, top: clientY - parent.top });
  };

  return (
    <div ref={surface} className="rdp-surface" data-remote-desktop data-cursor-mode={cursorMode}>
      <canvas
        ref={canvas}
        className="rdp-frame"
        aria-label={t("rdp.desktop")}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => pointerButton(event, true)}
        onPointerUp={(event) => pointerButton(event, false)}
        onPointerCancel={releaseButtons}
        onLostPointerCapture={releaseButtons}
        onPointerMove={(event) => {
          updateRemoteCursor(event.currentTarget, event.clientX, event.clientY);
          const now = performance.now();
          if (now - pointerSentAt.current < 16) return;
          const point = remotePoint(
            event.currentTarget,
            event.clientX,
            event.clientY,
            buttons.current.size > 0,
          );
          if (!point) return;
          position.current = point;
          pointerSentAt.current = now;
          send({ kind: "pointerMove", ...point });
        }}
        onPointerLeave={() => setCursorPosition(null)}
        onWheel={(event) => {
          const point = remotePoint(event.currentTarget, event.clientX, event.clientY);
          if (!point || !event.deltaY) return;
          event.preventDefault();
          const magnitude = Math.max(
            1,
            Math.min(255, Math.round(Math.abs(event.deltaY) * (event.deltaMode === 0 ? 1.2 : 120))),
          );
          send({ kind: "wheel", delta: -Math.sign(event.deltaY) * magnitude, ...point });
        }}
      />
      {cursorMode !== "local" && cursorPosition ? (
        <span
          className="rdp-remote-cursor"
          style={{ left: cursorPosition.left, top: cursorPosition.top }}
          aria-hidden="true"
        />
      ) : null}
      <textarea
        ref={keyboard}
        className="rdp-keyboard-input"
        aria-label={t("rdp.keyboardInput")}
        aria-describedby={keyboardHintId}
        aria-keyshortcuts={onFocusToolbar ? "Control+Alt+Home" : undefined}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onKeyDown={keyDown}
        onKeyUp={keyUp}
        onBlur={release}
        onCompositionStart={() => {
          composing.current = true;
          compositionCommit.current = null;
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          compositionCommit.current = event.data;
          text(event.data);
        }}
        onInput={(event) => {
          if (composing.current || (event.nativeEvent as InputEvent).isComposing) return;
          const value = event.currentTarget.value;
          const duplicate = value === compositionCommit.current;
          compositionCommit.current = null;
          if (duplicate) event.currentTarget.value = "";
          else text(value);
        }}
        onPaste={(event) => {
          event.preventDefault();
          compositionCommit.current = null;
          text(event.clipboardData.getData("text"));
        }}
      />
      {error && (
        <p className="rdp-error rdp-surface__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
