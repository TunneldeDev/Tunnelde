const FOCUSABLE = [
  "a[href]",
  "summary",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export function tabbableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((node) => {
    if (
      node.tabIndex < 0 ||
      node.matches(':disabled, input[type="hidden"]') ||
      node.closest("[hidden], [aria-hidden='true'], [inert]")
    )
      return false;
    for (
      let details = node.parentElement?.closest("details");
      details;
      details = details.parentElement?.closest("details") ?? null
    ) {
      if (!details.open && !details.querySelector(":scope > summary")?.contains(node)) return false;
    }
    for (let ancestor: HTMLElement | null = node; ancestor; ancestor = ancestor.parentElement) {
      const style = window.getComputedStyle(ancestor);
      if (style.display === "none" || style.visibility === "hidden") return false;
      if (ancestor === panel) break;
    }
    return true;
  });
}
