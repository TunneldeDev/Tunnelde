import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface OverlayLayer {
  root: HTMLDivElement;
  users: number;
  move: () => void;
}

const layers = new WeakMap<Document, OverlayLayer>();

function acquireLayer(doc: Document): OverlayLayer {
  let layer = layers.get(doc);
  if (!layer) {
    const root = doc.createElement("div");
    // Leave positioning, stacking and geometry to the existing overlay styles.
    root.style.display = "contents";
    const move = () => {
      const target = doc.fullscreenElement ?? doc.body;
      if (root.parentElement === target || root.contains(target)) return;
      const active = doc.activeElement;
      // Reparent the same portal container to retain React state and dialog order.
      target.append(root);
      if (active && root.contains(active) && "focus" in active) {
        (active as HTMLElement).focus({ preventScroll: true });
      }
    };
    layer = { root, users: 0, move };
    layers.set(doc, layer);
    move();
    doc.addEventListener("fullscreenchange", move);
  }
  layer.users += 1;
  return layer;
}

function subscribe(onChange: () => void) {
  const doc = document;
  const layer = acquireLayer(doc);
  onChange();
  return () => {
    layer.users -= 1;
    // A replacement dialog's DOM and autofocus can already be committed before
    // its subscription starts. Detaching the root here would discard that focus.
    if (layer.users === 0 && !layer.root.hasChildNodes()) {
      doc.removeEventListener("fullscreenchange", layer.move);
      layer.root.remove();
      layers.delete(doc);
    }
  };
}

function getHost() {
  return layers.get(document)?.root ?? null;
}

/** Document-wide overlays follow the current window's browser fullscreen layer. */
export function FullscreenPortal({ children }: { children: ReactNode }) {
  // Subscribe before mounting children so their autoFocus sees a connected host.
  const host = useSyncExternalStore(subscribe, getHost);
  return host ? createPortal(children, host) : null;
}
