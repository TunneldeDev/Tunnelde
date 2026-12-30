import { tabbableElements } from "@/components/ui/overlay/tabbableElements";
import type { Spotlight } from "./spotlight";

const interactive =
  'button, input:not([type="hidden"]), select, textarea, summary, a[href], [tabindex]';

/** Prefer the current choice or the first real field, even while a section is loading. */
export function primaryControl(target: HTMLElement) {
  if (target.matches("details")) return target.querySelector<HTMLElement>(":scope > summary");
  if (target.matches(interactive)) return target;
  return (
    target.querySelector<HTMLElement>(
      '[role="radio"][aria-checked="true"], input[type="radio"]:checked',
    ) ?? target.querySelector<HTMLElement>(interactive)
  );
}

export function inOpening(control: HTMLElement, ring: Spotlight["ring"]) {
  const rect = control.getBoundingClientRect();
  return (
    rect.left + rect.width / 2 >= ring.left &&
    rect.left + rect.width / 2 <= ring.left + ring.width &&
    rect.top + rect.height / 2 >= ring.top &&
    rect.top + rect.height / 2 <= ring.top + ring.height
  );
}

export function controlFits(control: HTMLElement, box: Spotlight["ring"]) {
  const rect = control.getBoundingClientRect();
  return rect.top >= box.top - 1 && rect.bottom <= box.top + box.height + 1;
}

/** Keep Tab inside the card and the visible part of the highlighted control group. */
export function tourTabStops({ target, ring }: Spotlight) {
  if (!target.isConnected || target.closest('[hidden], [inert], [aria-hidden="true"]')) return [];
  const nodes = target.matches(interactive) ? [target] : tabbableElements(target);
  return nodes.filter(
    (node) =>
      node.tabIndex >= 0 &&
      !node.matches(':disabled, [aria-disabled="true"]') &&
      inOpening(node, ring),
  );
}
