import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
});

// Node 26's experimental localStorage global can shadow jsdom's native
// Storage getter before setup runs. jsdom retains the real implementation on
// `_localStorage`; expose that exact instance so Storage.prototype spies work.
if (typeof window !== "undefined") {
  const nativeStorage = (window as Window & { _localStorage?: Storage })._localStorage;
  if (nativeStorage) {
    Object.defineProperty(window, "localStorage", {
      value: nativeStorage,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
      value: nativeStorage,
      writable: true,
      configurable: true,
    });
  }
}

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

// xterm measures glyphs and probes WebGL while mounting. jsdom intentionally
// has no Canvas implementation, so provide only the limited surface xterm
// needs. Other Canvas callers continue to use jsdom's native implementation
// and keep unexpected failures visible.
const nativeCanvasGetContext = HTMLCanvasElement.prototype.getContext;
const xtermCanvasContext = new Proxy(
  {
    measureText: () => ({ width: 0 }),
  },
  {
    get(target, property) {
      if (property in target) return target[property as keyof typeof target];
      return () => undefined;
    },
  },
);
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value(contextId: string, ...args: unknown[]) {
    const stack = new Error().stack ?? "";
    // pnpm can expose a virtual-store path or a hoisted scoped package.
    if (stack.includes("@xterm+") || /[/\\]node_modules[/\\]@xterm[/\\]/.test(stack)) {
      return contextId === "2d" ? xtermCanvasContext : null;
    }
    return Reflect.apply(nativeCanvasGetContext, this, [contextId, ...args]);
  },
});

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}
