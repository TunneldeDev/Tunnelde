import "@/i18n/i18n";

import { StrictMode, useState } from "react";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { afterEach, expect, it, vi } from "vitest";

import { WindowForwardingPanel } from "@/features/forwarding/components/WindowForwardingPanel";

import {
  createPanelViewState,
  PanelViewStateScope,
  type PanelViewCapsule,
} from "@/lib/panels/state/viewState";

import type { WindowViewRecord } from "@/lib/panels/native/windowViews";

import type { PanelWindowClient } from "@/lib/panels/native/windowClient";

import { createNativePluginViewClient } from "@/lib/panels/native/windowPluginClient";

import { usePanelWindows } from "@/store/workspace/panelWindows";

import type { FrontendViewProps } from "@/lib/extensions/uiSdkContract";

import type { FrontendForwarding } from "@/lib/extensions/contracts/forwarding/provider";

import type { ForwardingReadData } from "@/features/forwarding/data/readModel";

const mock = vi.hoisted(() => ({
  entries: new Map<string, WindowViewRecord>(),
  views: null as { client: PanelWindowClient } | null,
  denied: vi.fn(() => {
    throw new Error("main document access forbidden");
  }),
}));

vi.mock("@/lib/panels/native/windowViews", () => ({
  useWindowViews: { getState: () => ({ entries: mock.entries }) },
  windowViews: () => mock.views,
}));

vi.mock("@/components/layout/panels/WorkbenchPanel", () => ({
  useWorkbenchPanel: () => null,
  PanelHeader: () => <header>Forwarding</header>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mock.denied,
  convertFileSrc: (token: string) => `https://native/${token}`,
}));

vi.mock("@/store/hosts/hosts", () => ({
  useHosts: Object.assign(() => mock.denied(), { getState: mock.denied, subscribe: mock.denied }),
}));

vi.mock("@/store/session/ssh", () => ({
  useSsh: Object.assign(() => mock.denied(), { getState: mock.denied, subscribe: mock.denied }),
}));

vi.mock("@/store/workspace/navigation", () => ({
  useNavigation: Object.assign(() => mock.denied(), {
    getState: mock.denied,
    subscribe: mock.denied,
  }),
}));

vi.mock("@/store/ui/dialogs", () => ({
  useDialogs: Object.assign(() => mock.denied(), { getState: mock.denied, subscribe: mock.denied }),
}));

const original = usePanelWindows.getState();

const disposals: (() => void)[] = [];

afterEach(() => {
  cleanup();
  for (const dispose of disposals.splice(0)) dispose();
  usePanelWindows.setState(original, true);
  mock.views = null;
  mock.entries.clear();
  expect(mock.denied).not.toHaveBeenCalled();
  vi.clearAllMocks();
});

function fixture(staged = true, capsule?: PanelViewCapsule) {
  const controller = createPanelViewState(capsule);
  const lease = { panelId: "forwarding", windowId: "satellite", generation: 7 };
  let record: WindowViewRecord = {
    key: "offer",
    panelId: "forwarding",
    controller,
    staged,
    ...(!staged ? { lease } : {}),
  };
  const data: ForwardingReadData = {
    hosts: [
      {
        id: "host",
        name: "Server",
        host: "example",
        port: 22,
        username: "qa",
        authMethod: "password",
      },
    ],
    hostsLoading: false,
    sessions: [],
    rules: { entries: [], busy: false, error: null },
    groups: { entries: [], busy: false, error: null },
  };
  const descriptor = {
    selectionRevision: 4,
    capabilities: { write: true },
    view: {
      pluginId: "selected",
      runtimeId: "runtime",
      generation: 3,
      viewId: "forwards",
      entry: "index.mjs",
      sdkVersion: "0.1.0",
      title: "Provider",
      allowFloating: true,
    },
  };
  let forwarding!: FrontendForwarding;
  const activate = vi.fn();
  const disposeInstance = vi.fn();
  let savedDraft = "seed";
  const restore = vi.fn(async (value: unknown) => {
    savedDraft = (value as { draft: string }).draft;
  });
  const createView = vi.fn(() => ({
    component: function Provider({ forwarding: next }: FrontendViewProps) {
      forwarding = next!;
      const [draft, setDraft] = useState(savedDraft);
      return (
        <>
          <h3>Real native provider</h3>
          <input
            aria-label="Provider draft"
            value={draft}
            onChange={(e) => {
              savedDraft = e.target.value;
              setDraft(savedDraft);
            }}
          />
          {next && <next.Entries />}
        </>
      );
    },
    captureState: () => ({ draft: savedDraft }),
    restoreState: restore,
    dispose: disposeInstance,
  }));
  let childSerial = 0;
  const invoke = vi.fn(async (_command: string, { request }: { request: { action: string } }) => {
    if (request.action === "describeForwardingProvider") return descriptor;
    if (request.action === "openForwardingProvider")
      return { ...descriptor.view, token: `native-child-${++childSerial}` };
    return null;
  });
  const load = vi.fn(async () => ({ activate, createView }));
  const provider = createNativePluginViewClient(
    { windowId: "satellite", document: "document" },
    { invoke: invoke as never, load, report: vi.fn() },
  );
  const mutation = vi.fn(async () => ({ id: "group" }));
  const refresh = vi.fn(async () => null);
  let notifyProvider = () => {};
  const client = {
    windowId: "satellite",
    pluginViews: () => provider,
    subscribeForwardingProvider: async (changed: () => void) => {
      notifyProvider = changed;
      return () => {};
    },
    forwardingMutation: mutation,
    action: refresh,
  } as unknown as PanelWindowClient;
  mock.views = { client };
  mock.entries.set("forwarding", record);
  usePanelWindows.setState({
    available: true,
    windowId: "satellite",
    snapshot: { windows: [], panels: staged ? [] : [lease], transfers: [] },
  });
  const tree = () => (
    <PanelViewStateScope controller={controller}>
      <WindowForwardingPanel client={client} record={record} data={data} />
    </PanelViewStateScope>
  );
  disposals.push(() => {
    provider.dispose();
    controller.dispose();
  });
  return {
    client,
    controller,
    lease,
    data,
    tree,
    createView,
    activate,
    disposeInstance,
    invoke,
    descriptor,
    load,
    restore,
    mutation,
    refresh,
    notifyProvider: () => notifyProvider(),
    forwarding: () => forwarding,
    update: (next: Partial<WindowViewRecord>) => {
      record = { ...record, ...next };
      mock.entries.set("forwarding", record);
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("discovery failures reject actual staged readiness instead of acknowledging a loading/error shell", async () => {
  const f = fixture();
  f.invoke.mockRejectedValue(new Error("discovery unavailable"));
  render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await act(async () => {
    await expect(f.controller.waitReady(new AbortController().signal)).rejects.toThrow(
      "discovery unavailable",
    );
  });
  expect(f.createView).not.toHaveBeenCalled();
  expect(screen.queryByText("No forwarding rules yet")).toBeNull();
});

it.each([undefined, null, false, 0, ""])(
  "a falsy discovery rejection (%s) is still a failed stage, not explicit no-provider consent",
  async (error) => {
    const f = fixture();
    f.invoke.mockRejectedValue(error);
    render(f.tree());
    fireEvent.click(screen.getByRole("button", { name: "Server" }));
    const rejected = f.controller.waitReady(new AbortController().signal).then(
      () => "unexpectedly ready",
      () => "rejected",
    );
    await screen.findByRole("alert");
    expect(await rejected).toBe("rejected");
    expect(f.createView).not.toHaveBeenCalled();
    expect(screen.queryByText("No forwarding rules yet")).toBeNull();
  },
);

it("unmounting a pending discovery rejects the original readiness and never mounts its late provider", async () => {
  const f = fixture(),
    metadata = deferred<typeof f.descriptor>();
  f.invoke.mockImplementation(async () => metadata.promise);
  const view = render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  const rejected = expect(f.controller.waitReady(new AbortController().signal)).rejects.toThrow(
    "cancelled",
  );
  view.unmount();
  await rejected;
  await act(async () => {
    metadata.resolve(f.descriptor);
  });
  expect(f.createView).not.toHaveBeenCalled();
  expect(f.activate).not.toHaveBeenCalled();
});

it("explicit no-provider discovery resolves staged readiness without attaching a plugin", async () => {
  const f = fixture(),
    metadata = deferred<null>();
  f.invoke.mockImplementation(async () => metadata.promise);
  render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  let done = false;
  const waiting = f.controller.waitReady(new AbortController().signal).then(() => {
    done = true;
  });
  await Promise.resolve();
  expect(done).toBe(false);
  await act(async () => {
    metadata.resolve(null);
  });
  await waiting;
  expect(screen.getByText("No forwarding rules yet")).toBeTruthy();
  expect(f.createView).not.toHaveBeenCalled();
});

it("a selected module import failure rejects staged readiness and never renders builtin fallback as accepted content", async () => {
  const f = fixture();
  f.load.mockRejectedValue(new Error("module import failed"));
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(f.tree());
    fireEvent.click(screen.getByRole("button", { name: "Server" }));
    await act(async () => {
      await expect(f.controller.waitReady(new AbortController().signal)).rejects.toThrow();
    });
    await screen.findByRole("alert");
    await expect(f.controller.waitReady(new AbortController().signal)).rejects.toThrow();
    expect(screen.queryByText("No forwarding rules yet")).toBeNull();
    expect(f.createView).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
  }
});

it("StrictMode restarts readiness bindings without duplicate capture keys or reviving abandoned discovery waits", async () => {
  const f = fixture();
  render(<StrictMode>{f.tree()}</StrictMode>);
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  const waiting = f.controller.waitReady(new AbortController().signal);
  await screen.findByText("Real native provider");
  await waiting;
  expect(screen.getByText("Real native provider")).toBeTruthy();
  expect(f.activate).not.toHaveBeenCalled();
  expect(f.mutation).not.toHaveBeenCalled();
});

it("a real provider render failure cannot resolve staged readiness merely because its module loaded", async () => {
  const f = fixture();
  const instance = f.createView();
  f.createView.mockClear();
  f.createView.mockReturnValue({
    ...instance,
    component: () => {
      throw new Error("provider render failed");
    },
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(f.tree());
    fireEvent.click(screen.getByRole("button", { name: "Server" }));
    const rejected = expect(f.controller.waitReady(new AbortController().signal)).rejects.toThrow();
    await screen.findByRole("alert");
    await rejected;
    await expect(f.controller.waitReady(new AbortController().signal)).rejects.toThrow(
      "provider render failed",
    );
    expect(screen.queryByText("No forwarding rules yet")).toBeNull();
    // A new explicit selection attempt must get a new factory/readiness owner;
    // neither the rejected wait nor the error boundary may revive itself.
    f.createView.mockReturnValue(instance);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Real native provider");
    await f.controller.waitReady(new AbortController().signal);
    expect(f.activate).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
  }
});

it("a rejected provider restore never acknowledges destination readiness", async () => {
  const source = fixture(false);
  const sourceView = render(source.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("Real native provider");
  const capsule = await source.controller.captureAsync();
  sourceView.unmount();
  const f = fixture(true, capsule);
  f.restore.mockRejectedValue(new Error("provider restore failed"));
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    render(f.tree());
    const rejected = expect(f.controller.waitReady(new AbortController().signal)).rejects.toThrow();
    await screen.findByRole("alert");
    await rejected;
    expect(f.restore).toHaveBeenCalledOnce();
    expect(screen.queryByText("Real native provider")).toBeNull();
    expect(screen.queryByText("No forwarding rules yet")).toBeNull();
    await expect(f.controller.waitReady(new AbortController().signal)).rejects.toThrow();
    expect(f.activate).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
  }
});

it("capture cannot silently omit a provider discovered while its original capture was waiting", async () => {
  const f = fixture(),
    metadata = deferred<typeof f.descriptor>();
  f.invoke.mockImplementation(async (_, { request }) =>
    request.action === "describeForwardingProvider"
      ? metadata.promise
      : request.action === "openForwardingProvider"
        ? { ...f.descriptor.view, token: "late-capture-child" }
        : null,
  );
  render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  const rejected = expect(f.controller.captureAsync()).rejects.toThrow("changedDuringCapture");
  await act(async () => {
    metadata.resolve(f.descriptor);
  });
  await rejected;
  await screen.findByText("Real native provider");
  const captured = await f.controller.captureAsync();
  expect(JSON.stringify(captured)).toContain("plugin.factory");
  expect(JSON.stringify(captured)).not.toContain("late-capture-child");
});
