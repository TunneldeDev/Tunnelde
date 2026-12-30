import { describe, expect, it, vi } from "vitest";
import { placeSpotlight, visibleBox } from "@/features/tour/spotlight";

describe("tour callout geometry", () => {
  it("keeps the card inside the viewport and out of the highlighted area", () => {
    for (const [width, height] of [
      [1280, 800],
      [960, 620],
      [540, 400],
    ] as const) {
      const card = { width: 358, height: 267 };
      for (const target of [
        { left: 0, top: 0, width: 46, height },
        { left: width - 24, top: height - 24, width: 24, height: 24 },
        { left: width / 2 - 16, top: 14, width: 32, height: 24 },
        { left: 10, top: height - 24, width: width - 20, height: 24 },
        { left: 0, top: 0, width, height },
      ]) {
        const placement = placeSpotlight(target, card, { width, height });
        expect(placement).not.toBeNull();
        const {
          ring,
          card: { top, left },
        } = placement!;
        expect(top).toBeGreaterThanOrEqual(0);
        expect(left).toBeGreaterThanOrEqual(0);
        expect(left + card.width).toBeLessThanOrEqual(width);
        expect(top + card.height).toBeLessThanOrEqual(height);
        expect(
          left + card.width <= ring.left ||
            left >= ring.left + ring.width ||
            top + card.height <= ring.top ||
            top >= ring.top + ring.height,
        ).toBe(true);
      }
    }
  });

  it("does not draw a misleading ring for hidden, staged or offscreen controls", () => {
    const pane = document.createElement("div");
    pane.style.overflow = "auto";
    const button = document.createElement("button");
    pane.append(button);
    document.body.append(pane);
    try {
      vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 40, 200, 100));
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 80, 56));
      expect(visibleBox(button)).toEqual({ left: 40, top: 40, width: 60, height: 36 });
      pane.hidden = true;
      expect(visibleBox(button)).toBeNull();
      pane.hidden = false;
      pane.setAttribute("inert", "");
      expect(visibleBox(button)).toBeNull();
      pane.removeAttribute("inert");
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 200, 80, 56));
      expect(visibleBox(button)).toBeNull();
    } finally {
      pane.remove();
    }
    expect(visibleBox(button)).toBeNull();
  });
});
