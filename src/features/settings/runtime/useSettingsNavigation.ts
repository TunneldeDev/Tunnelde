import { useLayoutEffect, useState, type RefObject } from "react";

/** Settings owns scrolling, including destinations mounted by asynchronous forms. */
export function useSettingsNavigation(
  bodyRef: RefObject<HTMLDivElement | null>,
  resetKey: string,
  restoredAnchor: string | null,
  visible: boolean,
) {
  const [request, setRequest] = useState({ anchor: restoredAnchor, resetKey, sequence: 0 });
  const anchor = request.resetKey === resetKey ? request.anchor : restoredAnchor;
  useLayoutEffect(() => {
    const element = bodyRef.current;
    const ownerWindow = element?.ownerDocument.defaultView;
    if (!visible || !element || !ownerWindow) return;
    const scroller = element;
    const view = ownerWindow;
    if (!anchor) {
      scroller.scrollTop = 0;
      return;
    }

    let frame = 0;
    const observer = new view.MutationObserver(schedule);
    function schedule() {
      if (!frame) frame = view.requestAnimationFrame(reveal);
    }
    function reveal() {
      frame = 0;
      const target = Array.from(scroller.querySelectorAll<HTMLElement>("[id]")).find(
        (element) => element.id === anchor,
      );
      if (!target || target.closest("[hidden]")) return;
      const ancestors: HTMLElement[] = [];
      for (
        let element: HTMLElement | null = target;
        element !== scroller;
        element = element.parentElement
      ) {
        if (!element) return;
        ancestors.unshift(element);
      }
      let expanded = false;
      for (const element of ancestors) {
        if (element.tagName === "DETAILS" && !(element as HTMLDetailsElement).open) {
          (element as HTMLDetailsElement).open = true;
          expanded = true;
        }
      }
      // Native toggle events update controlled disclosures before measurement.
      if (expanded) {
        schedule();
        return;
      }
      if (
        target.closest('[aria-busy="true"]') ||
        target.querySelector('[aria-busy="true"]') ||
        !target.getClientRects().length
      )
        return;
      const bounds = scroller.getBoundingClientRect();
      const scale = scroller.offsetHeight ? bounds.height / scroller.offsetHeight : 1;
      if (!scale) return;
      const margin = parseFloat(view.getComputedStyle(target).scrollMarginTop) || 0;
      // Rectangles share this document's viewport. Convert transformed geometry
      // to local scroll units and leave every application/iframe ancestor alone.
      scroller.scrollTop +=
        (target.getBoundingClientRect().top - bounds.top) / scale - scroller.clientTop - margin;
      observer.disconnect();
    }
    observer.observe(scroller, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open", "hidden", "aria-busy", "class", "style"],
    });
    reveal();
    return () => {
      observer.disconnect();
      view.cancelAnimationFrame(frame);
    };
  }, [bodyRef, resetKey, anchor, request.sequence, visible]);

  return (anchor: string | null) =>
    setRequest((previous) => ({ anchor, resetKey, sequence: previous.sequence + 1 }));
}
