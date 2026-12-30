import { useLayoutEffect, type RefObject } from "react";
import type { TourStep } from "./catalog";
import { controlFits, inOpening, primaryControl } from "./controls";
import { placeSpotlight, visibleBox, type Spotlight } from "./spotlight";

interface Options {
  step: TourStep;
  tabId?: string;
  root: RefObject<HTMLElement | null>;
  onChange: (light: Spotlight | null) => void;
}

function candidates(step: TourStep, tabId?: string) {
  const destination = step.destination;
  const scope = tabId
    ? Array.from(document.querySelectorAll<HTMLElement>("[data-content-tab-id]")).find(
        (node) => node.dataset.contentTabId === tabId,
      )
    : null;
  // Never point into somebody else's saved host or half-written draft.
  const primary = tabId || (destination && "protocol" in destination) ? scope : document;
  const result = Array.from(primary?.querySelectorAll<HTMLElement>(step.target) ?? [], (node) => ({
    node,
    fallback: false,
  }));
  for (const selector of step.fallback ?? [])
    for (const node of document.querySelectorAll<HTMLElement>(selector))
      result.push({ node, fallback: true });
  return result;
}

/** Follow lazy mounts, tab moves and viewport changes. No idle polling or business actions. */
export function useSpotlight({ step, tabId, root, onChange }: Options) {
  useLayoutEffect(() => {
    const panel = root.current?.closest<HTMLElement>(".td-dialog");
    if (!panel) return;
    const owner = panel;
    const body = owner.querySelector<HTMLElement>(".td-dialog__body");
    let frame = 0;
    let observed: HTMLElement | null = null;
    let reveal = true;
    let browsing = false;
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(relayout) : null;
    function relayout() {
      reveal = true;
      schedule();
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    function measure() {
      frame = 0;
      // Measure the uncompressed body so a constrained card cannot oscillate
      // between fitting its band and expanding over the highlighted control.
      const rect = owner.getBoundingClientRect();
      const overflow = body ? Math.max(0, body.scrollHeight - body.clientHeight) : 0;
      const card = {
        width: rect.width,
        height: Math.min(innerHeight - 24, Math.ceil(rect.height + overflow)),
      };
      let light: Spotlight | null = null;
      let target: HTMLElement | null = null;
      for (const { node, fallback } of candidates(step, tabId)) {
        const active = document.activeElement;
        const control =
          active instanceof HTMLElement && node.contains(active) ? active : primaryControl(node);
        let box = visibleBox(node);
        if (
          tabId &&
          (!fallback || node.hasAttribute("data-settings-destination")) &&
          !node.closest('[hidden], [inert], [aria-hidden="true"]') &&
          (node !== observed ||
            (!browsing && (reveal || !box || (control && !inOpening(control, box))))) &&
          node.getClientRects().length
        ) {
          // Settings may reset its scroll position after the first mount. A tall
          // section also grows as detection finishes or a disclosure is opened.
          const options = { inline: "nearest", behavior: "instant" } as const;
          node.scrollIntoView?.({
            ...options,
            block: control && control !== node ? "start" : "nearest",
          });
          box = visibleBox(node);
          if (control && box && control !== node && !controlFits(control, box)) {
            control.scrollIntoView?.({ ...options, block: "nearest" });
            box = visibleBox(node);
          }
        }
        if (!box) continue;
        const placement = placeSpotlight(
          box,
          card,
          { width: innerWidth, height: innerHeight },
          control && inOpening(control, box) ? control.getBoundingClientRect() : undefined,
        );
        if (!placement) continue;
        target = node;
        light = { ...placement, fallback, target: node };
        break;
      }
      if (target !== observed) {
        browsing = false;
        if (observed) resize?.unobserve(observed);
        if (target) resize?.observe(target);
        observed = target;
      }
      reveal = false;
      onChange(light);
    }
    const inSurface = (node: EventTarget | null) =>
      node instanceof Element && !!node.closest(".terminal-surface, .sftp-pane__body");
    // Terminal output and virtual file rows do not move their surrounding controls.
    const observer = new MutationObserver((changes) => {
      if (changes.some(({ target }) => !inSurface(target))) schedule();
    });
    observer.observe(document.querySelector(".app") ?? document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "inert", "open", "disabled"],
    });
    resize?.observe(owner);
    if (root.current) resize?.observe(root.current);
    const onScroll = (event: Event) => {
      if (!inSurface(event.target)) schedule();
    };
    const browse = (event: Event) => {
      if (event.target instanceof Node && observed?.contains(event.target)) browsing = true;
    };
    const onResize = () => {
      browsing = false;
      relayout();
    };
    window.addEventListener("wheel", browse, true);
    window.addEventListener("touchmove", browse, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    document.addEventListener("fullscreenchange", onResize);
    measure();
    return () => {
      resize?.disconnect();
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("wheel", browse, true);
      window.removeEventListener("touchmove", browse, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("fullscreenchange", onResize);
    };
  }, [step, tabId, root, onChange]);
}
