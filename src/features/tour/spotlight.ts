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
  card: { left: number; top: number; maxHeight?: number };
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
      a.card.maxHeight === b.card.maxHeight &&
      a.ring.left === b.ring.left &&
      a.ring.top === b.ring.top &&
      a.ring.width === b.ring.width &&
      a.ring.height === b.ring.height)
  );
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** Place the callout in the nearest free band, keeping the entire card on screen. */
export function placeSpotlight(box: Box, card: Size, viewport: Size, control?: Box) {
  const edge = 12;
  // The opening is the actual hit area. The decorative padding lives in CSS.
  const gap = 18;
  const left = Math.max(0, box.left);
  const top = Math.max(0, box.top);
  const right = Math.min(viewport.width, box.left + box.width);
  const bottom = Math.min(viewport.height, box.top + box.height);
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
  // On short screens, a wide row of choices can span both vertical
  // placements. Keep the current option fully accessible beside the card.
  const below = maxY - gap;
  const above = edge + card.height + gap;
  if (control && control.top + control.height > below && control.top < above) {
    const start = edge + card.width + gap;
    const end = maxX - gap;
    if (control.left >= start)
      return { ring: { ...ring, left: start, width: right - start }, card: { left: edge, top: y } };
    if (control.left + control.width <= end)
      return { ring: { ...ring, width: end - left }, card: { left: maxX, top: y } };
    // In a short pane a full-width control leaves no side band. Let the
    // instruction body scroll, with the title and navigation still visible.
    const startY = Math.max(top, control.top);
    const endY = Math.min(bottom, control.top + control.height);
    const before = Math.floor(startY - edge - gap);
    const after = Math.floor(viewport.height - endY - edge - gap);
    if (Math.max(before, after) >= 176) {
      if (before >= after)
        return {
          ring: { ...ring, top: startY, height: bottom - startY },
          card: { left: x, top: edge, maxHeight: before },
        };
      return {
        ring: { ...ring, height: endY - top },
        card: { left: x, top: endY + gap, maxHeight: after },
      };
    }
  }
  // A long section can span both card positions. Keep the first action visible.
  const useTop = control
    ? control.top + control.height > below && control.top >= above
    : viewport.height - bottom < top;
  const exposed = useTop
    ? { ...ring, top: above, height: bottom - above }
    : { ...ring, height: below - top };
  if (exposed.height < 12) return null;
  return { ring: exposed, card: { left: x, top: useTop ? edge : maxY } };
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
