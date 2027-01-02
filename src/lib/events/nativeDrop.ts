import { getCurrentWebview } from "@tauri-apps/api/webview";

interface FinderDrop {
  paths: string[];
  position: { x: number; y: number };
  webviewHeight: number;
}

export interface NativeFileHover {
  x: number;
  y: number;
  paths: string[];
}

function finderPoint(payload: FinderDrop) {
  // Wry already reports AppKit points on Retina. Only the system title
  // bar above the DOM viewport needs to be subtracted (zero in compact mode).
  const inset = payload.webviewHeight - window.innerHeight;
  return { x: payload.position.x, y: payload.position.y - inset };
}

/** Deliver file drops in the viewport coordinates used by elementFromPoint. */
export async function onNativeFileDrop(
  os: string | undefined,
  receive: (paths: string[], x: number, y: number) => void,
  hover?: (position: NativeFileHover | null) => void,
) {
  const view = getCurrentWebview();
  const mac = os ? os === "macos" : navigator.platform.startsWith("Mac");
  // Only enter and drop carry paths. Never use the hover cache to execute a drop.
  let paths: string[] = [];
  if (mac) {
    const stopDrop = await view.listen<FinderDrop>("ui://finder-drop", ({ payload }) => {
      paths = [];
      const { x, y } = finderPoint(payload);
      receive(payload.paths, x, y);
    });
    if (!hover) return stopDrop;
    try {
      const stopHover = await view.listen<FinderDrop | null>("ui://finder-hover", ({ payload }) => {
        if (!payload) {
          paths = [];
          hover(null);
          return;
        }
        if (payload.paths.length) paths = payload.paths;
        hover({ ...finderPoint(payload), paths });
      });
      return () => {
        stopHover();
        stopDrop();
      };
    } catch (error) {
      stopDrop();
      throw error;
    }
  }
  return view.onDragDropEvent(({ payload }) => {
    if (payload.type === "leave") {
      paths = [];
      hover?.(null);
      return;
    }
    const scale = window.devicePixelRatio || 1;
    const x = payload.position.x / scale;
    const y = payload.position.y / scale;
    if (payload.type === "drop") {
      paths = [];
      receive(payload.paths, x, y);
      return;
    }
    if (payload.type === "enter") paths = payload.paths;
    hover?.({ paths, x, y });
  });
}
