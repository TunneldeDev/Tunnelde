import { useLayoutEffect, type RefObject } from "react";
import type { TourStep } from "./catalog";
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
    let frame = 0;
    let observed: HTMLElement | null = null;
    const scrolled = new WeakSet<HTMLElement>();
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    function measure() {
      frame = 0;
      const card = owner.getBoundingClientRect();
      let light: Spotlight | null = null;
      let target: HTMLElement | null = null;
      for (const { node, fallback } of candidates(step, tabId)) {
        if (
          tabId &&
          (!fallback || node.hasAttribute("data-settings-destination")) &&
          !scrolled.has(node) &&
          !node.closest("[hidden], [inert]") &&
          node.getClientRects().length
        ) {
          scrolled.add(node);
          node.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
        }
        const box = visibleBox(node);
        if (!box) continue;
        const placement = placeSpotlight(box, card, { width: innerWidth, height: innerHeight });
        if (!placement) continue;
        target = node;
        light = { ...placement, fallback, target: node };
        break;
      }
      if (target !== observed) {
        if (observed) resize?.unobserve(observed);
        if (target) resize?.observe(target);
        observed = target;
      }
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
    const onScroll = (event: Event) => {
      if (!inSurface(event.target)) schedule();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", schedule);
    document.addEventListener("fullscreenchange", schedule);
    measure();
    return () => {
      resize?.disconnect();
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("fullscreenchange", schedule);
    };
  }, [step, tabId, root, onChange]);
}
