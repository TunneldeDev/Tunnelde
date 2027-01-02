import { afterEach, beforeEach, vi } from "vitest";

const {
  apiMock,
  eventMock,
  instances,
  inputs,
  fitTerminal,
  keyboard,
  copyMock,
  webglInstances,
  webglState,
  contextLoss,
  selections,
  oscHandlers,
} = vi.hoisted(() => ({
  apiMock: {
    sshResize: vi.fn(),
    sshWrite: vi.fn(),
    historyRecord: vi.fn(),
    historyList: vi.fn(),
    sshAttach: vi.fn(),
    sshDetach: vi.fn(),
    sshDisconnect: vi.fn(),
    clipboardReadText: vi.fn(),
    clipboardPasteTerminal: vi.fn(),
    clipboardWriteText: vi.fn(),
  },
  eventMock: { onSshData: vi.fn(), onSshClosed: vi.fn() },
  instances: [] as Array<{
    options: Record<string, unknown>;
    rows: number;
    cols: number;
    focus: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    paste: ReturnType<typeof vi.fn>;
    input: ReturnType<typeof vi.fn>;
    selectAll: ReturnType<typeof vi.fn>;
    hasSelection: ReturnType<typeof vi.fn>;
    getSelection: ReturnType<typeof vi.fn>;
    clearSelection: ReturnType<typeof vi.fn>;
    modes: { mouseTrackingMode: string };
    open: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    unicode: { activeVersion: string; register: ReturnType<typeof vi.fn> };
  }>,
  inputs: [] as Array<(data: string) => void>,
  fitTerminal: vi.fn<() => void>(),
  keyboard: [] as Array<(event: KeyboardEvent) => boolean>,
  copyMock: vi.fn(),
  webglState: { failLoad: false },
  webglInstances: [] as Array<{
    activate: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    onContextLoss: ReturnType<typeof vi.fn>;
    unsubscribe: ReturnType<typeof vi.fn>;
  }>,
  contextLoss: [] as Array<() => void>,
  selections: [] as Array<() => void>,
  oscHandlers: [] as Array<(data: string) => boolean | Promise<boolean>>,
}));

vi.mock("@/lib/api/ipc", () => ({ api: apiMock, events: eventMock, isTauri: () => true }));
vi.mock("@/lib/session/clipboard", () => ({ copyText: copyMock }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit = fitTerminal;
  },
}));
vi.mock("@xterm/addon-serialize", () => ({
  SerializeAddon: class {
    activate = vi.fn();
    serialize = vi.fn(() => "");
    dispose = vi.fn();
  },
}));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    activate = vi.fn(() => {
      if (webglState.failLoad) {
        throw new Error("WebGL2 unavailable");
      }
    });
    dispose = vi.fn();
    unsubscribe = vi.fn();
    onContextLoss = vi.fn((callback: () => void) => {
      contextLoss.push(callback);
      return { dispose: this.unsubscribe };
    });
    constructor() {
      webglInstances.push(this);
    }
  },
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    options: Record<string, unknown>;
    focus = vi.fn();
    write = vi.fn();
    dispose = vi.fn();
    paste = vi.fn();
    input = vi.fn((data: string): void => {
      inputs[instances.indexOf(this)]?.(data);
    });
    selectAll = vi.fn();
    hasSelection = vi.fn(() => false);
    getSelection = vi.fn(() => "selected text");
    clearSelection = vi.fn(() => this.hasSelection.mockReturnValue(false));
    modes = { mouseTrackingMode: "none" };
    onSelectionChange = vi.fn((callback: () => void) => {
      selections.push(callback);
      return { dispose: vi.fn() };
    });
    onWriteParsed = vi.fn(() => ({ dispose: vi.fn() }));
    onScroll = vi.fn(() => ({ dispose: vi.fn() }));
    onResize = vi.fn(() => ({ dispose: vi.fn() }));
    attachCustomKeyEventHandler = vi.fn((callback: (event: KeyboardEvent) => boolean) => {
      keyboard.push(callback);
    });
    loadAddon = vi.fn((addon: { activate?: (terminal: unknown) => void }) => {
      addon.activate?.(this);
    });
    open = vi.fn();
    refresh = vi.fn();
    parser = {
      registerOscHandler: vi.fn(
        (_id: number, callback: (data: string) => boolean | Promise<boolean>) => {
          oscHandlers.push(callback);
          return { dispose: vi.fn() };
        },
      ),
    };
    unicode = { activeVersion: "6", register: vi.fn() };
    onData = vi.fn((callback: (data: string) => void) => {
      inputs.push(callback);
      return { dispose: vi.fn() };
    });
    rows = 24;
    cols = 80;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      instances.push(this);
    }
  },
}));

import "@/i18n/i18n";

import { useSettings } from "@/store/preferences/settings";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useDialogs } from "@/store/ui/dialogs";
import { useSsh } from "@/store/session/ssh";

import { useContextMenu } from "@/store/ui/contextMenu";
import { previewColors } from "@/lib/prefs/colors";

const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");

beforeEach(() => {
  previewColors(null);
  instances.length = 0;
  inputs.length = 0;
  keyboard.length = 0;
  webglInstances.length = 0;
  contextLoss.length = 0;
  selections.length = 0;
  oscHandlers.length = 0;
  webglState.failLoad = false;
  vi.clearAllMocks();
  apiMock.sshResize.mockResolvedValue(undefined);
  apiMock.sshWrite.mockResolvedValue(undefined);
  apiMock.historyRecord.mockResolvedValue(undefined);
  apiMock.historyList.mockReset().mockResolvedValue([]);
  apiMock.sshAttach.mockResolvedValue(undefined);
  apiMock.sshDetach.mockResolvedValue(0);
  apiMock.sshDisconnect.mockResolvedValue(undefined);
  apiMock.clipboardReadText.mockResolvedValue("pasted\ntext");
  apiMock.clipboardPasteTerminal
    .mockReset()
    .mockResolvedValue({ kind: "text", value: "pasted\ntext" });
  apiMock.clipboardWriteText.mockResolvedValue(undefined);
  eventMock.onSshData.mockResolvedValue(vi.fn());
  eventMock.onSshClosed.mockResolvedValue(vi.fn());
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS } });
  useDialogs.setState({ dialog: { kind: "none" } });
  useContextMenu.setState({ menu: null });
  useSsh.setState({
    sessions: [
      {
        id: "s1",
        hostId: "h1",
        title: "host",
        address: "host:22",
        cols: 80,
        rows: 24,
        connectedAt: 0,
      },
    ],
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 1),
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: vi.fn().mockResolvedValue([]), ready: Promise.resolve() },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (originalFonts) {
    Object.defineProperty(document, "fonts", originalFonts);
  } else {
    Reflect.deleteProperty(document, "fonts");
  }
});

export {
  apiMock,
  contextLoss,
  copyMock,
  eventMock,
  fitTerminal,
  inputs,
  instances,
  keyboard,
  oscHandlers,
  selections,
  webglInstances,
  webglState,
};

// JSDOM cannot construct a trusted OS keyboard event. Keep its native
// accessors and cancellation state while modeling the browser gesture.
export function pasteGesture(init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { ...init, cancelable: true });
  return new Proxy(event, {
    get(target, key) {
      if (key === "isTrusted") return true;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
