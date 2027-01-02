import { getCurrentWebview } from "@tauri-apps/api/webview";

interface FinderDrop {
  paths: string[];
  position: { x: number; y: number };
  webviewHeight: number;
}

/** Deliver file drops in the viewport coordinates used by elementFromPoint. */
export function onNativeFileDrop(
  os: string | undefined,
  receive: (paths: string[], x: number, y: number) => void,
) {
  const view = getCurrentWebview();
  const mac = os ? os === "macos" : navigator.platform.startsWith("Mac");
  if (mac) {
    return view.listen<FinderDrop>("ui://finder-drop", ({ payload }) => {
      // Wry already reports AppKit points on Retina. Only the system title
      // bar above the DOM viewport needs to be subtracted (zero in compact mode).
      const inset = payload.webviewHeight - window.innerHeight;
      receive(payload.paths, payload.position.x, payload.position.y - inset);
    });
  }
  return view.onDragDropEvent(({ payload }) => {
    if (payload.type !== "drop") return;
    const scale = window.devicePixelRatio || 1;
    receive(payload.paths, payload.position.x / scale, payload.position.y / scale);
  });
}
