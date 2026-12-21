import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { presentError } from "@/lib/api/errors";

interface Controller {
  setEnabled(enabled: boolean): void;
  toggle(): void;
}

export function useRdpFullscreen(
  page: RefObject<HTMLElement | null>,
  enabled: boolean,
  onError: (message: string) => void,
) {
  const [fullscreen, setFullscreen] = useState(false);
  const controller = useRef<Controller | null>(null);

  useLayoutEffect(() => {
    const element = page.current;
    if (!element) return;
    const doc = element.ownerDocument;
    const win = doc.defaultView!;
    let allowed = false;
    let retired = false;
    let entering = false;
    let exiting = false;
    let exitFailed = false;
    let owned = false;
    let ownership = 0;
    let cancelledEntry = false;
    let composing = false;
    const consumed = new Set<string>();
    const ownsFullscreen = () => doc.fullscreenElement === element;
    const releaseListener = () => {
      if (retired && !entering && !exiting) doc.removeEventListener("fullscreenchange", sync);
    };
    const report = (reason: unknown) => {
      if (!retired) onError(presentError(reason));
    };
    const exitOwned = async () => {
      if (!ownsFullscreen() || exiting) return;
      const currentOwnership = ownership;
      exiting = true;
      try {
        await doc.exitFullscreen();
      } catch (reason) {
        // Keep an explicit retry available without an automatic rejection loop.
        if (ownsFullscreen() && currentOwnership === ownership) exitFailed = true;
        report(reason);
      } finally {
        exiting = false;
        if (!retired) setFullscreen(ownsFullscreen());
        releaseListener();
      }
    };
    function sync() {
      const current = ownsFullscreen();
      if (current !== owned) {
        owned = current;
        ownership++;
        exitFailed = false;
      }
      if (!retired) setFullscreen(owned);
      if (owned && (!allowed || cancelledEntry) && !exitFailed) void exitOwned();
    }
    const enter = async () => {
      if (retired || !allowed || entering || exiting || doc.fullscreenElement) return;
      entering = true;
      cancelledEntry = false;
      exitFailed = false;
      try {
        await element.requestFullscreen();
      } catch (reason) {
        report(reason);
      } finally {
        entering = false;
        // Recheck ownership even if fullscreenchange has not arrived yet, or
        // the view disconnected/unmounted while the browser admitted the entry.
        sync();
        releaseListener();
      }
    };
    const control: Controller = {
      setEnabled(value) {
        allowed = value;
        if (!value && entering) cancelledEntry = true;
        sync();
      },
      toggle() {
        if (ownsFullscreen()) {
          exitFailed = false;
          void exitOwned();
        } else void enter();
      },
    };
    const shortcut = (event: KeyboardEvent) => {
      const code = event.code || event.key;
      if (consumed.has(code)) {
        event.preventDefault();
        event.stopPropagation();
        if (event.type === "keyup") consumed.delete(code);
        return;
      }
      if (
        event.type !== "keydown" ||
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        composing ||
        event.key !== "Enter" ||
        !event.ctrlKey ||
        !event.altKey ||
        event.shiftKey ||
        event.metaKey ||
        event.getModifierState("AltGraph") ||
        (!allowed && !ownsFullscreen()) ||
        (doc.fullscreenElement && !ownsFullscreen())
      )
        return;
      consumed.add(code);
      event.preventDefault();
      // Capture both halves of Enter before RdpSurface translates remote keys.
      // Modifier releases continue to the surface that sent their key downs.
      event.stopPropagation();
      control.toggle();
    };
    const composition = (event: CompositionEvent) => {
      composing = event.type === "compositionstart";
    };
    const blur = () => {
      composing = false;
      consumed.clear();
    };
    controller.current = control;
    doc.addEventListener("fullscreenchange", sync);
    element.addEventListener("keydown", shortcut, true);
    element.addEventListener("keyup", shortcut, true);
    element.addEventListener("compositionstart", composition, true);
    element.addEventListener("compositionend", composition, true);
    win.addEventListener("blur", blur);
    return () => {
      retired = true;
      allowed = false;
      controller.current = null;
      element.removeEventListener("keydown", shortcut, true);
      element.removeEventListener("keyup", shortcut, true);
      element.removeEventListener("compositionstart", composition, true);
      element.removeEventListener("compositionend", composition, true);
      win.removeEventListener("blur", blur);
      sync();
      // A pending entry still owns its completion and releases only this page.
      releaseListener();
    };
  }, [onError, page]);

  useLayoutEffect(() => controller.current?.setEnabled(enabled), [enabled]);
  const toggleFullscreen = useCallback(() => controller.current?.toggle(), []);
  return { fullscreen, toggleFullscreen };
}
