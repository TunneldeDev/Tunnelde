import { describe, expect, it, vi } from "vitest";
import { primaryControl } from "@/features/tour/controls";
import { placeSpotlight, visibleBox } from "@/features/tour/spotlight";

describe("tour callout geometry", () => {
  it("targets the disclosure before any selected option hidden inside it", () => {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const option = document.createElement("input");
    option.type = "radio";
    option.checked = true;
    details.append(summary, option);
    expect(primaryControl(details)).toBe(summary);
  });

  it.each([334, 694])("leaves the active protocol at x=%i clickable in a short pane", (left) => {
    const control = new DOMRect(left, 222, 128, 22);
    const { card, ring } = placeSpotlight(
      { left: 332, top: 198, width: 614, height: 49 },
      { width: 358, height: 317 },
      { width: 960, height: 540 },
      control,
    )!;
    expect(ring.left).toBeLessThanOrEqual(control.left);
    expect(ring.left + ring.width).toBeGreaterThanOrEqual(control.right);
    expect(ring.top).toBeLessThanOrEqual(control.top);
    expect(ring.top + ring.height).toBeGreaterThanOrEqual(control.bottom);
    expect(card.left + 358 <= ring.left || card.left >= ring.left + ring.width).toBe(true);
  });

  it("keeps even the outer edge of a toolbar button inside the opening", () => {
    const button = { left: 0, top: 0, width: 32, height: 24 };
    const result = placeSpotlight(button, { width: 358, height: 280 }, { width: 960, height: 620 });
    expect(result?.ring).toEqual(button);
  });

  it.each([234, 314])("constrains the guide around a full-width disclosure at y=%i", (top) => {
    const control = new DOMRect(262, top, 674, 32);
    const { card, ring } = placeSpotlight(
      { left: 262, top: top - 2, width: 674, height: 36 },
      { width: 358, height: 364 },
      { width: 960, height: 620 },
      control,
    )!;
    expect(ring.top).toBeLessThanOrEqual(control.top);
    expect(ring.top + ring.height).toBeGreaterThanOrEqual(control.bottom);
    expect(card.maxHeight).toBeGreaterThan(200);
    expect(card.top + card.maxHeight!).toBeLessThanOrEqual(620);
    expect(card.top + card.maxHeight! <= ring.top || card.top >= ring.top + ring.height).toBe(true);
  });

  it("leaves the first action exposed even when a bottom-aligned section is too tall", () => {
    const placement = placeSpotlight(
      { left: 100, top: 120, width: 530, height: 530 },
      { width: 320, height: 250 },
      { width: 650, height: 670 },
      new DOMRect(110, 210, 120, 32),
    )!;
    expect(placement.ring.top).toBeLessThanOrEqual(120);
    expect(placement.ring.top + placement.ring.height).toBeGreaterThanOrEqual(242);
    expect(placement.card.top).toBeGreaterThanOrEqual(placement.ring.top + placement.ring.height);
  });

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
