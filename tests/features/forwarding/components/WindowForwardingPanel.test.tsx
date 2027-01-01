import "@/i18n/i18n";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { habitStorage } from "@/lib/habits/storage";
import type { FrontendViewProps } from "@/lib/extensions/uiSdkContract";
import type { FrontendForwarding } from "@/lib/extensions/contracts/forwarding/provider";
import type { ForwardingReadData } from "@/features/forwarding/data/readModel";
import { HOST_MIME } from "@/components/layout/hosts/HostRow";

const mock = vi.hoisted(() => ({
  entries: new Map<string, WindowViewRecord>(),
  views: null as { client: PanelWindowClient } | null,
  forwardingHostImport: vi.fn(),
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
  PanelHeader: ({ children }: { children?: ReactNode }) => <header>Forwarding{children}</header>,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mock.denied,
  convertFileSrc: (token: string) => `https://native/${token}`,
}));

vi.mock("@/lib/api/ipc", () => ({
  isTauri: () => true,
  api: { forwardingHostImport: mock.forwardingHostImport },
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
  habitStorage.removeItem("tunnelde.forwarding.sourceMap");
  habitStorage.removeItem("tunnelde.forwarding.sources");
  for (const dispose of disposals.splice(0)) dispose();
  usePanelWindows.setState(original, true);
  mock.views = null;
  mock.entries.clear();
  expect(mock.denied).not.toHaveBeenCalled();
  vi.clearAllMocks();
});

function fixture(staged = true, capsule?: PanelViewCapsule) {
  mock.forwardingHostImport.mockResolvedValue({
    id: "forwarding-copy",
    name: "Server copy",
    host: "example",
    port: 22,
    username: "qa",
    authMethod: "password",
    protocol: "ssh",
  });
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
    sourceHosts: [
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

it("promotes a real staged provider without remounting its child/input or acquiring main stores and retires staged action callbacks", async () => {
  const f = fixture();
  const view = render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("Real native provider");
  const old = f.forwarding();
  expect(old.capabilities.write).toBe(false);
  fireEvent.change(screen.getByLabelText("Provider draft"), {
    target: { value: "unsaved provider draft" },
  });
  act(() => {
    f.update({ staged: false, lease: f.lease });
    view.rerender(f.tree());
  });
  await waitFor(() => expect(f.forwarding().capabilities.write).toBe(true));
  expect(screen.getByLabelText("Provider draft")).toHaveProperty("value", "unsaved provider draft");
  expect(f.createView).toHaveBeenCalledOnce();
  expect(f.activate).not.toHaveBeenCalled();
  expect(() => old.requestAdd()).toThrow();
  fireEvent.click(screen.getByRole("button", { name: "New forwarding group" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Group name" }), {
    target: { value: "Native group" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(f.mutation).toHaveBeenCalledExactlyOnceWith(f.lease, {
      operation: "saveGroup",
      hostId: "host",
      name: "Native group",
    }),
  );
  expect(f.refresh).toHaveBeenCalledWith(f.lease, { kind: "refreshForwarding" });
  expect(f.createView).toHaveBeenCalledOnce();
  view.unmount();
  await waitFor(() => expect(f.disposeInstance).toHaveBeenCalledOnce());
});

it("relays host reordering with the active native lease", async () => {
  const f = fixture(false);
  f.data.hosts.push({ ...f.data.hosts[0]!, id: "second", name: "Second server" });
  render(f.tree());
  const first = screen.getByRole("button", { name: "Server" });
  const second = screen.getByRole("button", { name: "Second server" });
  const dataTransfer = {
    types: [HOST_MIME],
    getData: () => "host",
    setData: vi.fn(),
    effectAllowed: "none",
  };
  await waitFor(() => expect(first.closest("[draggable]")).toHaveProperty("draggable", true));
  fireEvent.dragStart(first, { dataTransfer });
  expect(dataTransfer.setData).toHaveBeenCalledWith(HOST_MIME, "host");
  fireEvent.drop(second, { dataTransfer, clientY: 1 });
  await waitFor(() =>
    expect(f.refresh).toHaveBeenCalledWith(f.lease, {
      kind: "moveForwardingHost",
      dragId: "host",
      targetId: "second",
      position: "after",
    }),
  );
});

it("opens the host requested by the main forwarding navigation snapshot", async () => {
  const f = fixture();
  f.data.target = { hostId: "host", revision: 1 };
  render(f.tree());
  await screen.findByText("Real native provider");
  expect(screen.queryByRole("button", { name: "All forwarding hosts" })).toBeNull();
  expect(screen.getByRole("button", { name: "Server" }).getAttribute("aria-current")).toBe("page");
});

it("imports a local host and opens its forwarding panel in the satellite", async () => {
  const f = fixture();
  f.data.importedHostIds = [];
  render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Import SSH host" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("checkbox", { name: /Server/ }));
  fireEvent.click(screen.getByRole("button", { name: "Import selected (1)" }));
  await screen.findByText("Real native provider");
  expect(habitStorage.getItem("tunnelde.forwarding.sources")).toBe(JSON.stringify(["host"]));
  expect(screen.getByRole("button", { name: "Server copy" }).getAttribute("aria-current")).toBe(
    "page",
  );
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  expect(screen.getByRole("button", { name: "Server" }).getAttribute("aria-current")).toBe("page");
  await screen.findByText("Real native provider");
});

it("keeps partial imports through model refresh and retries only failed hosts", async () => {
  const f = fixture(false);
  const second = { ...f.data.sourceHosts![0]!, id: "second", name: "Second server" };
  f.data.sourceHosts = [...f.data.sourceHosts!, second];
  const finish = deferred<typeof second>();
  mock.forwardingHostImport.mockImplementation((id: string) => {
    if (id === "second") return finish.promise;
    return Promise.resolve({ ...f.data.sourceHosts![0]!, id: "copy-host", name: "Server copy" });
  });
  const view = render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Import SSH host" }));
  fireEvent.click(screen.getByRole("button", { name: "Select all" }));
  fireEvent.click(screen.getByRole("button", { name: "Import selected (2)" }));
  await screen.findByRole("button", { name: "Server copy" });
  expect(screen.getByRole("button", { name: /Importing/ })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
  await act(async () => finish.reject(new Error("Second host unavailable")));
  expect((await screen.findByRole("alert")).textContent).toContain("Second host unavailable");
  expect(screen.queryByRole("checkbox", { name: /^Server / })).toBeNull();
  expect(screen.getByRole("checkbox", { name: /Second server/ })).toHaveProperty("checked", true);

  f.data.hosts = [{ ...f.data.hosts[0]!, name: "Updated server" }];
  view.rerender(f.tree());
  expect(screen.getByRole("button", { name: "Updated server" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Server copy" })).toBeTruthy();
  mock.forwardingHostImport.mockResolvedValue({ ...second, id: "copy-second" });
  fireEvent.click(screen.getByRole("button", { name: "Import selected (1)" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(mock.forwardingHostImport.mock.calls.map(([id]) => id)).toEqual([
    "host",
    "second",
    "second",
  ]);
  expect(screen.getByRole("button", { name: "Second server" }).getAttribute("aria-current")).toBe(
    "page",
  );
  expect(screen.getByRole("button", { name: "Server copy" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Second server" })).toBeTruthy();

  const imported = { ...second, id: "copy-second", name: "Updated imported server" };
  f.data.hosts = [...f.data.hosts, imported];
  view.rerender(f.tree());
  expect(screen.getByRole("button", { name: imported.name })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Second server" })).toBeNull();
  f.data.hosts = f.data.hosts.filter((host) => host.id !== imported.id);
  view.rerender(f.tree());
  expect(screen.queryByRole("button", { name: imported.name })).toBeNull();
  expect(screen.queryByRole("button", { name: "Second server" })).toBeNull();
});

it("does not recreate factories on live model refresh or reuse a retired action generation", async () => {
  const f = fixture(false);
  const view = render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("Real native provider");
  await waitFor(() => expect(f.forwarding().capabilities.write).toBe(true));
  const old = f.forwarding();
  f.data.groups = {
    ...f.data.groups,
    entries: [{ id: "empty", hostId: "host", name: "Empty", revision: "one" }],
  };
  view.rerender(f.tree());
  expect(f.createView).toHaveBeenCalledOnce();
  act(() => {
    f.update({ lease: { ...f.lease, generation: 8 } });
    view.rerender(f.tree());
  });
  expect(() => old.requestAdd()).toThrow();
  await waitFor(() => expect(f.forwarding().capabilities.write).toBe(true));
  expect(f.createView).toHaveBeenCalledOnce();
  expect(f.activate).not.toHaveBeenCalled();
  expect(f.mutation).not.toHaveBeenCalled();
});

it("recovers a metadata failure on the local promotion commit without resetting the edited provider", async () => {
  const f = fixture();
  const view = render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("Real native provider");
  fireEvent.change(screen.getByLabelText("Provider draft"), {
    target: { value: "keep edited staged draft" },
  });
  f.invoke.mockRejectedValueOnce(new Error("native ownership already promoted"));
  act(() => f.notifyProvider());
  await screen.findByText("native ownership already promoted");
  await expect(f.controller.captureAsync()).rejects.toThrow("native ownership already promoted");
  act(() => {
    f.update({ staged: false, lease: f.lease });
    view.rerender(f.tree());
  });
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  await waitFor(() => expect(f.forwarding().capabilities.write).toBe(true));
  expect(screen.getByLabelText("Provider draft")).toHaveProperty(
    "value",
    "keep edited staged draft",
  );
  expect(JSON.stringify(await f.controller.captureAsync())).toContain("keep edited staged draft");
  expect(f.createView).toHaveBeenCalledOnce();
  expect(f.disposeInstance).not.toHaveBeenCalled();
  expect(f.activate).not.toHaveBeenCalled();
});

it("a discovery Retry preserves the existing provider draft and child instead of invoking factory reset", async () => {
  const f = fixture(false);
  render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("Real native provider");
  fireEvent.change(screen.getByLabelText("Provider draft"), {
    target: { value: "unsaved draft before metadata failure" },
  });
  f.invoke.mockRejectedValueOnce(new Error("temporary discovery error"));
  act(() => f.notifyProvider());
  await screen.findByText("temporary discovery error");
  await expect(f.controller.captureAsync()).rejects.toThrow("temporary discovery error");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.getByLabelText("Provider draft")).toHaveProperty(
    "value",
    "unsaved draft before metadata failure",
  );
  expect(JSON.stringify(await f.controller.captureAsync())).toContain(
    "unsaved draft before metadata failure",
  );
  expect(f.createView).toHaveBeenCalledOnce();
  expect(f.disposeInstance).not.toHaveBeenCalled();
  expect(f.activate).not.toHaveBeenCalled();
});

it("captures and restores provider state, selected host and builtin editor fields without credentials or action authority", async () => {
  const f = fixture(false);
  const view = render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("Real native provider");
  fireEvent.change(screen.getByLabelText("Provider draft"), {
    target: { value: "portable provider draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add forward" }));
  const name = screen.getByRole("textbox", { name: "Name" });
  fireEvent.change(name, { target: { value: "Unsaved rule" } });
  const capsule = await f.controller.captureAsync();
  const wire = JSON.stringify(capsule);
  expect(wire).toContain("portable provider draft");
  expect(wire).toContain("Unsaved rule");
  expect(wire).not.toContain("native-child-");
  expect(wire).not.toContain("document");
  view.unmount();
  const destination = fixture(true, capsule);
  render(destination.tree());
  await waitFor(() =>
    expect(screen.getByLabelText("Provider draft")).toHaveProperty(
      "value",
      "portable provider draft",
    ),
  );
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "Unsaved rule");
  expect(destination.createView).toHaveBeenCalledOnce();
  expect(destination.activate).not.toHaveBeenCalled();
  expect(destination.mutation).not.toHaveBeenCalled();
});

it("renders and edits builtin rules only after native discovery explicitly selects no provider", async () => {
  const f = fixture(false);
  f.invoke.mockImplementation(async () => null);
  render(f.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("No forwarding rules yet");
  expect(screen.queryByText("Real native provider")).toBeNull();
  expect(f.createView).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Add forward" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
    target: { value: "Builtin draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(f.mutation).toHaveBeenCalled());
  expect(f.mutation.mock.calls[0]).toEqual([
    f.lease,
    expect.objectContaining({
      operation: "save",
      rule: expect.objectContaining({ name: "Builtin draft", hostId: "host" }),
    }),
  ]);
  expect(f.activate).not.toHaveBeenCalled();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function ParentReadiness({
  controller,
  report,
  children,
}: {
  controller: ReturnType<typeof createPanelViewState>;
  report: (work: Promise<void>) => void;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    expect(controller.hasReadiness()).toBe(true);
    report(controller.waitReady(new AbortController().signal));
  }, [controller, report]);
  return children;
}

it("registers before a parent layout check and waits for delayed metadata, module load and actual restored factory render", async () => {
  // Restore a real source capsule so the destination must complete restoreState.
  const source = fixture(false);
  const originalView = render(source.tree());
  fireEvent.click(screen.getByRole("button", { name: "Server" }));
  await screen.findByText("Real native provider");
  const capsule = await source.controller.captureAsync();
  originalView.unmount();
  const f = fixture(true, capsule),
    metadata = deferred<typeof f.descriptor>();
  const module = deferred<Awaited<ReturnType<typeof f.load>>>(),
    restored = deferred<void>();
  f.invoke.mockImplementation(async (_command, { request }) =>
    request.action === "describeForwardingProvider"
      ? metadata.promise
      : request.action === "openForwardingProvider"
        ? { ...f.descriptor.view, token: "original-child" }
        : null,
  );
  const actualModule = await f.load();
  f.load.mockReturnValue(module.promise);
  f.restore.mockReturnValue(restored.promise);
  let complete = false,
    waiting!: Promise<void>;
  const report = (work: Promise<void>) => {
    waiting = work.then(() => {
      complete = true;
    });
  };
  render(
    <ParentReadiness controller={f.controller} report={report}>
      {f.tree()}
    </ParentReadiness>,
  );
  await Promise.resolve();
  expect(complete).toBe(false);
  await act(async () => {
    metadata.resolve(f.descriptor);
  });
  await waitFor(() => expect(f.load).toHaveBeenCalledTimes(2));
  expect(complete).toBe(false);
  expect(f.createView).not.toHaveBeenCalled();
  await act(async () => {
    module.resolve(actualModule);
  });
  await waitFor(() => expect(f.restore).toHaveBeenCalledOnce());
  expect(complete).toBe(false);
  expect(screen.queryByText("Real native provider")).toBeNull();
  await act(async () => {
    restored.resolve();
  });
  await waiting;
  expect(screen.getByText("Real native provider")).toBeTruthy();
  expect(complete).toBe(true);
  expect(f.activate).not.toHaveBeenCalled();
});
