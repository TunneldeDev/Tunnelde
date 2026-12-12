import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, GripVertical, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { TitleBarStyle } from "@/lib/api/types";
import { isTauri } from "@/lib/api/ipc";
import { presentError } from "@/lib/api/errors";
import { useSettings } from "@/store/preferences/settings";
import { toast } from "@/store/ui/toasts";

/** Compact window chrome replaces the OS title bar; it contains no app menu. */
export function WindowTitleBar({
  style: viewStyle,
  os: viewOs,
}: { style?: TitleBarStyle; os?: string } = {}) {
  const { t } = useTranslation();
  const storedStyle = useSettings((state) => state.settings.titleBarStyle);
  const storedOs = useSettings((state) => state.info?.os);
  const style = viewStyle ?? storedStyle;
  const os = viewOs ?? storedOs;
  const [maximized, setMaximized] = useState(false);
  const enabled = isTauri() && style === "compact";
  const mac = os === "macos";

  useEffect(() => {
    if (!enabled || mac) return;
    const window = getCurrentWindow();
    let alive = true;
    let version = 0;
    let unlisten: (() => void) | undefined;
    const refresh = () => {
      const request = ++version;
      void window
        .isMaximized()
        .then((value) => {
          if (alive && request === version) setMaximized(value);
        })
        .catch(() => undefined);
    };
    refresh();
    void window
      .onResized(refresh)
      .then((stop) => {
        if (alive) unlisten = stop;
        else stop();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [enabled, mac]);

  const run = (action: () => Promise<unknown>) => {
    void action().catch((error) => toast(presentError(error), "error"));
  };
  const toggle = () =>
    run(async () => {
      const window = getCurrentWindow();
      await window.toggleMaximize();
      setMaximized(await window.isMaximized());
    });

  useEffect(() => {
    if (!enabled) return;
    const isDragTarget = (target: EventTarget | null) =>
      target instanceof Element &&
      !target.closest(".pane__header--movable") &&
      target.matches(".pane__header, .pane__tabs, .panel__head, .panel__title");
    const drag = (event: MouseEvent) => {
      if (event.button === 0 && event.detail < 2 && isDragTarget(event.target)) {
        event.preventDefault();
        void getCurrentWindow()
          .startDragging()
          .catch((error) => toast(presentError(error), "error"));
      }
    };
    const maximize = (event: MouseEvent) => {
      if (!isDragTarget(event.target)) return;
      const window = getCurrentWindow();
      void window
        .toggleMaximize()
        .then(() => window.isMaximized())
        .then(setMaximized)
        .catch((error) => toast(presentError(error), "error"));
    };
    document.addEventListener("mousedown", drag);
    document.addEventListener("dblclick", maximize);
    return () => {
      document.removeEventListener("mousedown", drag);
      document.removeEventListener("dblclick", maximize);
    };
  }, [enabled]);

  if (!enabled || mac) return null;

  return (
    <div className="window-titlebar" role="toolbar" aria-label={t("window.controls")}>
      <div
        className="window-titlebar__drag"
        title={t("window.drag")}
        onMouseDown={(event) => {
          if (event.button === 0 && event.detail < 2) run(() => getCurrentWindow().startDragging());
        }}
        onDoubleClick={toggle}
      >
        <GripVertical size={12} aria-hidden="true" />
      </div>
      <div className="window-titlebar__controls">
        <button
          type="button"
          aria-label={t("window.minimize")}
          title={t("window.minimize")}
          onClick={() => run(() => getCurrentWindow().minimize())}
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          aria-label={t(maximized ? "window.restore" : "window.maximize")}
          title={t(maximized ? "window.restore" : "window.maximize")}
          onClick={toggle}
        >
          {maximized ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button
          type="button"
          className="is-close"
          aria-label={t("window.close")}
          title={t("window.close")}
          onClick={() => run(() => getCurrentWindow().close())}
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
