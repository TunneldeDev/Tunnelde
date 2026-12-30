interface Size {
  width: number;
  height: number;
}
interface Box extends Size {
  left: number;
  top: number;
}

export interface Spotlight {
  target: HTMLElement;
  ring: Box;
  card: { left: number; top: number };
  fallback: boolean;
}

export function sameSpotlight(a: Spotlight | null, b: Spotlight | null) {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.target === b.target &&
      a.fallback === b.fallback &&
      a.card.left === b.card.left &&
      a.card.top === b.card.top &&
      a.ring.left === b.ring.left &&
      a.ring.top === b.ring.top &&
      a.ring.width === b.ring.width &&
      a.ring.height === b.ring.height)
  );
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** Place the callout in the nearest free band, keeping the entire card on screen. */
export function placeSpotlight(box: Box, card: Size, viewport: Size) {
  const edge = 12;
  const gap = 14;
  const left = Math.max(3, box.left - 4);
  const top = Math.max(3, box.top - 4);
  const right = Math.min(viewport.width - 3, box.left + box.width + 4);
  const bottom = Math.min(viewport.height - 3, box.top + box.height + 4);
  const maxX = viewport.width - card.width - edge;
  const maxY = viewport.height - card.height - edge;
  const x = clamp((left + right - card.width) / 2, edge, maxX);
  const y = clamp((top + bottom - card.height) / 2, edge, maxY);
  const ring = { left, top, width: right - left, height: bottom - top };
  if (ring.width <= 0 || ring.height <= 0) return null;
  if (right + gap <= maxX) return { ring, card: { left: right + gap, top: y } };
  if (left - gap - card.width >= edge)
    return { ring, card: { left: left - gap - card.width, top: y } };
  if (bottom + gap <= maxY) return { ring, card: { left: x, top: bottom + gap } };
  if (top - gap - card.height >= edge)
    return { ring, card: { left: x, top: top - gap - card.height } };
  // For a pane that fills the screen, highlight the visible part beside the card.
  const above = viewport.height - bottom < top;
  const exposed = above
    ? { ...ring, top: Math.max(top, edge + card.height + gap) }
    : { ...ring, height: Math.min(ring.height, maxY - gap - top) };
  if (above) exposed.height = bottom - exposed.top;
  if (exposed.height < 12) return null;
  return { ring: exposed, card: { left: x, top: above ? edge : maxY } };
}

/** A retained tab may have a layout box while hidden, staged, or clipped by a scrollport. */
export function visibleBox(node: HTMLElement): Box | null {
  if (!node.isConnected || node.closest('[hidden], [inert], [aria-hidden="true"]')) return null;
  const { left, right, top, bottom } = node.getBoundingClientRect();
  if (right <= left || bottom <= top || getComputedStyle(node).visibility !== "visible")
    return null;
  let x = Math.max(0, left);
  let y = Math.max(0, top);
  let x2 = Math.min(innerWidth, right);
  let y2 = Math.min(innerHeight, bottom);
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    const horizontal = style.overflowX || style.overflow || "visible";
    const vertical = style.overflowY || style.overflow || "visible";
    if (style.display === "contents" || (horizontal === "visible" && vertical === "visible"))
      continue;
    const clip = parent.getBoundingClientRect();
    if (horizontal !== "visible") {
      x = Math.max(x, clip.left);
      x2 = Math.min(x2, clip.right);
    }
    if (vertical !== "visible") {
      y = Math.max(y, clip.top);
      y2 = Math.min(y2, clip.bottom);
    }
  }
  return x2 - x >= 4 && y2 - y >= 4 ? { left: x, top: y, width: x2 - x, height: y2 - y } : null;
}
