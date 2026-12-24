import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { rdpApi, type RdpInputRequest, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { paintFrame, remotePoint, resizedDimension } from "./frame";
import { usePanelViewController } from "@/lib/panels/state/viewState";
import type { RdpDesktopApi } from "./windowServices";
import { fixedDesktopSize, type RdpDisplay } from "./display";
import type { RdpCursorMode } from "@/lib/api/desktopHosts";
import { createRdpFaultReporter, reconcileSurfaceFailure } from "./diagnostics";
import { useRdpWindowVisibility } from "./useRdpWindowVisibility";
import { toast, useToasts } from "@/store/ui/toasts";

type KeyRequest = Extract<RdpInputRequest, { kind: "key" }>;

export function RdpSurface({
  sessionId,
  generation,
  inputEpoch,
  stalledResize,
  visible: panelVisible,
  onSnapshot,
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
  stalledResize?: RdpSessionSnapshot["stalledResize"];
  visible: boolean;
  onSnapshot?: (value: RdpSessionSnapshot) => void;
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
  const windowVisible = useRdpWindowVisibility();
  const visible = panelVisible && windowVisible;
  const { id, width, height } = stalledResize ?? {};
  useLayoutEffect(() => {
    if (!active || !visible || id === undefined) return;
    let current = true;
    const action = {
      label: t("rdp.retryResize"),
      onClick: async () => {
        if (current && !document.hidden)
          await api.input(sessionId, generation, { kind: "retryResize", id }, inputEpoch);
      },
    };
    toast(t("rdp.resizeStalled", { width, height }), "info", action);
    return () => {
      current = false;
      const store = useToasts.getState();
      const notice = store.items.find((item) => item.action === action);
      if (notice) store.dismiss(notice.id);
    };
  }, [active, visible, id, width, height, api, sessionId, generation, inputEpoch, t]);
  const [canvasEpoch, resetCanvas] = useState(0);
  const interval = useRef<object | null>(null);
  useLayoutEffect(() => {
    if (!visible) return;
    interval.current = {};
    return () => {
      interval.current = null;
    };
  }, [visible, sessionId, api, generation, inputEpoch]);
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
  const [inputFault] = useState(() => createRdpFaultReporter("input"));
  const [frameFault] = useState(() => createRdpFaultReporter("frame"));
  const [cursorPosition, setCursorPosition] = useState<{ left: number; top: number } | null>(null);
  const reportFailure = useCallback(
    async (reason: unknown, reporter: typeof frameFault, current: () => boolean) => {
      const retired = await reconcileSurfaceFailure(
        reason,
        api,
        sessionId,
        generation,
        inputEpoch,
        current,
        onSnapshot,
      );
      if (!retired && current()) reporter.failed(reason);
    },
    [api, sessionId, generation, inputEpoch, onSnapshot],
  );
  const send = useCallback(
    (request: RdpInputRequest) => {
      const span = interval.current;
      const current = () => span !== null && interval.current === span && !document.hidden;
      queue.current = queue.current
        .then(() => api.input(sessionId, generation, request, inputEpoch))
        .then(
          () => {
            if (current()) inputFault.recovered();
          },
          (reason) => reportFailure(reason, inputFault, current),
        );
    },
    [api, generation, sessionId, inputEpoch, reportFailure, inputFault],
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
    if (!active || !visible) {
      release();
      keyboard.current?.blur();
    }
  }, [active, visible, release]);

  useEffect(() => {
    if (!visible) return;
    let running = true;
    const element = canvas.current;
    const restored = () => resetCanvas((value) => value + 1);
    element?.addEventListener("contextrestored", restored);
    const current = () => running && !document.hidden;
    let timer = 0;
    // A remounted view always reconstructs its canvas from a complete frame.
    let revision = 0;
    const poll = async () => {
      if (!current()) return;
      let delay = 33;
      try {
        const packet = await api.frame(sessionId, generation, revision);
        if (!current()) return;
        if (packet.byteLength && element) {
          const painted = paintFrame(element, packet);
          if (painted === null) throw new Error("rdp.frameUnavailable");
          revision = painted;
        }
        frameFault.recovered();
      } catch (reason) {
        revision = 0;
        delay = 250;
        await reportFailure(reason, frameFault, current);
      }
      if (current()) timer = window.setTimeout(() => void poll(), delay);
    };
    void poll();
    return () => {
      running = false;
      element?.removeEventListener("contextrestored", restored);
      window.clearTimeout(timer);
    };
  }, [api, generation, sessionId, visible, canvasEpoch, reportFailure, frameFault]);

  const requestedSize = useRef("");
  useEffect(() => {
    if (!visible || !surface.current) return;
    const resize = ({ width, height }: { width: number; height: number }) => {
      const key = [sessionId, generation, inputEpoch, width, height].join(":");
      if (document.hidden || key === requestedSize.current) return;
      requestedSize.current = key;
      send({ kind: "resize", width, height });
    };
    if (display !== "window") {
      resize(fixedDesktopSize(display, customWidth, customHeight));
      return;
    }
    let timer = 0;
    const observer = new ResizeObserver(([entry]) => {
      window.clearTimeout(timer);
      if (!entry || entry.contentRect.width < 1 || entry.contentRect.height < 1) return;
      const { width: availableWidth, height: availableHeight } = entry.contentRect;
      timer = window.setTimeout(() => {
        const width = resizedDimension(availableWidth * window.devicePixelRatio, 320, 7680);
        const height = resizedDimension(availableHeight * window.devicePixelRatio, 200, 4320);
        if (width * height <= 16 * 1024 * 1024) resize({ width, height });
      }, 160);
    });
    observer.observe(surface.current);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [send, visible, display, customWidth, customHeight, sessionId, generation, inputEpoch]);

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
    </div>
  );
}
