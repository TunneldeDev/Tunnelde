import { vi } from "vitest";

export const positions: Record<string, number> = {
  "settings-plugin-security": 120,
  "settings-plugin-security-restricted": 160,
  "settings-plugin-security-approved": 340,
  "settings-plugin-recovery": 440,
  "settings-plugin-sources": 620,
  "settings-plugin-source-community": 740,
  "settings-plugin-node": 900,
  "settings-plugin-node-status": 960,
  "settings-plugin-node-actions": 1080,
  "settings-plugin-providers": 1280,
  "settings-plugin-mounts": 1340,
  "settings-plugin-provider-terminal": 1560,
  "settings-plugin-provider-fileBrowser": 1640,
  "settings-plugin-configuration": 1900,
  "settings-plugin-configuration-example": 2100,
  "settings-plugin-configuration-example-general": 2300,
  "settings-plugin-configuration-example-extra": 2500,
};

// jsdom has no layout engine. Model viewport geometry independently of the
// navigation algorithm, with nested offset parents, a border and transform scale.
export function installGeometry(doc: Document, scale = 1) {
  const prototype = Object.getPrototypeOf(
    Object.getPrototypeOf(doc.createElement("div")),
  ) as HTMLElement;
  vi.spyOn(prototype, "offsetHeight", "get").mockReturnValue(400);
  vi.spyOn(prototype, "clientTop", "get").mockReturnValue(2);
  vi.spyOn(prototype, "offsetTop", "get").mockReturnValue(9);
  vi.spyOn(prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const scroller = this.closest<HTMLElement>(".settings__body");
    const top =
      this === scroller
        ? 70
        : 70 + (2 + (positions[this.id] ?? 600) - (scroller?.scrollTop ?? 0)) * scale;
    return {
      top,
      bottom: top + 400 * scale,
      height: 400 * scale,
      left: 0,
      right: 500,
      width: 500,
      x: 0,
      y: top,
      toJSON() {},
    };
  });
  vi.spyOn(prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
    let ancestor = this.parentElement;
    while (ancestor) {
      if (ancestor.tagName === "DETAILS" && !(ancestor as HTMLDetailsElement).open)
        return [] as unknown as DOMRectList;
      ancestor = ancestor.parentElement;
    }
    return this.closest("[hidden]")
      ? ([] as unknown as DOMRectList)
      : ([this.getBoundingClientRect()] as unknown as DOMRectList);
  });
}
