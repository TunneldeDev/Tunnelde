import i18n from "@/i18n/i18n";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
import { useSecurity, type SecurityStatus } from "@/features/security/api";
import { within } from "@testing-library/react";
import "@/features/rdp/NativeRdpPage";
// Load the lazy workspace page before timing the Connect interaction.
import "@/features/hosts/detail/NativeHostPage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { desktopHostProfile } from "@/lib/api/desktopHosts";
import { HostTree } from "@/components/layout/hosts/HostTree";
import { TabContent, WorkspaceContents } from "@/components/layout/panes/TabContent";
import { HostPanelScope } from "@/features/hosts/panel/context";
import { createHostTargetIndex, projectHost } from "@/features/hosts/panel/projection";
import { hostPanelSource } from "@/features/hosts/panel/source";
import { executeHostPanelCommand, useHostPanelDialogs } from "@/features/hosts/panel/execute";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";
import { PanelInteractionScope } from "@/lib/panels/state/interaction";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useDialogs } from "@/store/ui/dialogs";
import { useWorkspace } from "@/store/workspace";
import { usePlugins } from "@/store/plugins";
import { useHostTransfer } from "@/lib/hosts/transfer";
import { useHostColumns } from "@/store/hosts/hostColumns";
import { useHostDecorations } from "@/store/hosts/hostDecorations";
import { useSsh } from "@/store/session/ssh";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import type { Host, Group } from "@/lib/api/types";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import { HostPanelDialogs } from "@/features/hosts/panel/HostPanelDialogs";
import { ContextMenuHost } from "@/components/ui/overlay/ContextMenu";
import { useContextMenu } from "@/store/ui/contextMenu";

vi.mock("@/lib/api/desktopHosts", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  desktopHostProfile: vi.fn(),
}));

const host = (id: string): Host => ({
  id,
  name: `Host ${id}`,
  groupId: null,
  host: `${id}.example.invalid`,
  port: 22,
  protocol: "ssh",
  username: "qa",
  authMethod: "key",
  keyPath: "/only/display/key",
  serialDevice: null,
  baudRate: null,
  serialOptions: null,
  favorite: false,
  color: null,
  tags: ["QA"],
  note: null,
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 1,
  updatedAt: 1,
});
const group: Group = {
  id: "g",
  name: "Group QA",
  parentId: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
};
const initialHosts = useHosts.getState(),
  initialSettings = useSettings.getState(),
  initialDialogs = useDialogs.getState(),
  initialWorkspace = useWorkspace.getState();
beforeEach(() => {
  useHosts.setState({ ...initialHosts, hosts: [host("a"), host("b")], groups: [group] });
  useSettings.setState({
    ...initialSettings,
    settings: { ...DEFAULT_SETTINGS, hostDirectConnect: false },
  });
  useDialogs.setState({ ...initialDialogs, dialog: { kind: "none" } });
  useWorkspace.setState({ ...initialWorkspace, tabs: [], activeId: null });
  usePlugins.setState({ items: [] });
  useHostColumns.setState({ columns: [] });
  useHostDecorations.setState({ byHost: new Map() });
  useSsh.setState({ connectingHostIds: [] });
  useHostTransfer.getState().close();
  useHostPanelDialogs.setState({ sshImport: false });
  useContextMenu.getState().close();
});
afterEach(() => {
  vi.restoreAllMocks();
  useHosts.setState(initialHosts);
  useSettings.setState(initialSettings);
  useDialogs.setState(initialDialogs);
  useWorkspace.setState(initialWorkspace);
});
it.each(
  (["rdp", "vnc"] as const).flatMap((protocol) =>
    (["tree", "table"] as const).flatMap((view) =>
      [false, true].map((selected) => ({ protocol, view, selected })),
    ),
  ),
)(
  "leaves one $protocol tab after double click in $view view (already selected: $selected)",
  ({ protocol, view, selected }) => {
    const desktop = { ...host("a"), protocol, port: protocol === "rdp" ? 3389 : 5900 };
    useHosts.setState({ hosts: [desktop] });
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, hostList: { ...DEFAULT_SETTINGS.hostList, view } },
    });
    const tree = render(<HostTree />);
    const name = screen.getByText(desktop.name);
    if (selected) fireEvent.click(name, { detail: 1 });
    fireEvent.click(name, { detail: 1 });
    expect(useWorkspace.getState().tabs).toMatchObject([{ kind: "host", preview: true }]);
    fireEvent.click(name, { detail: 2 });
    fireEvent.doubleClick(name, { detail: 2 });
    tree.unmount();
    const { tabs, panes, activeId } = useWorkspace.getState();
    expect(tabs).toMatchObject([{ kind: protocol, hostId: desktop.id }]);
    expect(panes[0]?.tabIds).toEqual([activeId]);
    expect(activeId).toBe(tabs[0]?.id);
  },
);
it("omits the host total and keeps the RDP preview replaceable during asynchronous Connect", async () => {
  const desktop = { ...host("a"), protocol: "rdp" as const, port: 3389 };
  useHosts.setState({ hosts: [desktop, host("b")] });
  useWorkspace.getState().openHost(desktop);
  vi.mocked(desktopHostProfile).mockResolvedValue({
    password: null,
    remembered: true,
    options: { domain: "QA", display: "window" },
  });
  const action = vi.fn(async () => true);
  const client = { action } as unknown as PanelWindowClient;
  const lease = { panelId: "host-view:a", windowId: "main", generation: 1 };
  const page = render(
    <PanelInteractionScope value={{ client, lease, staged: false }}>
      <TabContent />
      <WorkspaceContents />
    </PanelInteractionScope>,
  );
  const connect = await screen.findByRole("button", { name: "Connect" });
  expect(screen.queryByText("2 hosts")).toBeNull();
  await screen.findByDisplayValue("QA");
  expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
  expect(desktopHostProfile).toHaveBeenCalledExactlyOnceWith({
    action: "inspect",
    target: expect.objectContaining({ hostId: desktop.id }),
  });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "fixture-private" } });
  expect(JSON.stringify(useWorkspace.getState().tabs)).not.toContain("fixture-private");
  fireEvent.click(connect);
  expect(action).toHaveBeenCalledWith(lease, {
    kind: "hostDetail",
    command: { operation: "connect", host: hostPanelSource.snapshot().hostTargets.a },
  });
  expect(useWorkspace.getState().tabs[0]?.preview).toBe(true);
  page.unmount();
});
const vnc = vi.hoisted(() => ({ start: vi.fn(), open: vi.fn() }));
vi.mock("@novnc/novnc", () => ({
  default: class extends EventTarget {
    constructor(...args: unknown[]) {
      super();
      vnc.start(...args);
    }
    disconnect() {}
  },
}));
vi.mock("@/features/vnc/VncSocket", () => ({
  VncSocket: class {
    open = vnc.open;
    close() {}
  },
}));

function idle(sessionId: string): RdpSessionSnapshot {
  return {
    sessionId,
    generation: 1,
    revision: 1,
    inputEpoch: 0,
    status: "disconnected",
    error: null,
    certificate: null,
  };
}
async function preview(protocol: "rdp" | "vnc" = "rdp") {
  const desktop = {
    ...host("a"),
    protocol,
    port: protocol === "rdp" ? 3389 : 5900,
    authMethod: "password" as const,
    keyPath: null,
  };
  useHosts.setState({ hosts: [desktop] });
  vi.spyOn(nativeEvents, "on").mockResolvedValue(() => {});
  vi.spyOn(rdpApi, "session").mockResolvedValue(null);
  vi.spyOn(rdpApi, "probe").mockImplementation(async (id) => idle(id));
  vi.spyOn(rdpApi, "connect").mockImplementation(async ({ sessionId }) => ({
    ...idle(sessionId),
    status: "connecting",
    revision: 2,
  }));
  vi.spyOn(rdpApi, "disconnect").mockImplementation(async (id) => ({
    ...idle(id),
    inputEpoch: 1,
    revision: 3,
  }));
  let options: Awaited<ReturnType<typeof desktopHostProfile>>["options"] = {
    domain: protocol === "rdp" ? "OFFICE" : "",
    display: "window",
  };
  vi.mocked(desktopHostProfile)
    .mockClear()
    .mockImplementation(async (request) => {
      if (request.action === "save") options = request.options;
      return {
        remembered: true,
        password: request.action === "load" ? "saved-fixture" : null,
        options,
      };
    });
  const page = render(
    <>
      <HostTree />
      <TabContent />
      <WorkspaceContents />
    </>,
  );
  const row = screen.getByText(desktop.name);
  fireEvent.click(row, { detail: 1 });
  const connect = await screen.findByRole("button", { name: "Connect" });
  await waitFor(() =>
    expect(
      screen.getByRole("switch", { name: "Remember password" }).getAttribute("aria-checked"),
    ).toBe("true"),
  );
  expect(screen.getAllByRole("button", { name: "Connect" })).toHaveLength(1);
  expect(screen.getByLabelText("Host").closest(".host-page")).toBeTruthy();
  expect(screen.queryByText(i18n.t("rdp.signIn"))).toBeNull();
  expect(rdpApi.probe).not.toHaveBeenCalled();
  expect(rdpApi.connect).not.toHaveBeenCalled();
  expect(desktopHostProfile).toHaveBeenCalledExactlyOnceWith({
    action: "inspect",
    target: expect.objectContaining({ protocol }),
  });
  return { row, connect, page };
}

it("saves advanced settings without a session and uses them for a single double-click connection", async () => {
  const { row, page } = await preview();
  fireEvent.click(screen.getByRole("button", { name: i18n.t("rdp.advancedSettings") }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("switch", { name: i18n.t("rdp.clipboardSync") }));
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(desktopHostProfile).toHaveBeenLastCalledWith({
    action: "save",
    target: expect.anything(),
    options: expect.objectContaining({ clipboardSync: false }),
  });
  expect(useWorkspace.getState().tabs).toMatchObject([{ kind: "host", preview: true }]);
  expect(rdpApi.probe).not.toHaveBeenCalled();
  fireEvent.click(row, { detail: 1 });
  fireEvent.click(row, { detail: 2 });
  await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledOnce(), { timeout: 3000 });
  expect(rdpApi.connect).toHaveBeenCalledWith(
    expect.objectContaining({
      hostId: "a",
      password: "saved-fixture",
      clipboardSync: false,
      domain: "OFFICE",
    }),
  );
  expect(useWorkspace.getState().tabs).toMatchObject([{ kind: "rdp", hostId: "a" }]);
  fireEvent.click(await screen.findByRole("button", { name: i18n.t("common.cancel") }));
  await screen.findByDisplayValue("OFFICE");
  expect(screen.getByLabelText("Password").closest(".host-page")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Connect" })).toHaveLength(1);
  expect(screen.queryByText(i18n.t("rdp.signIn"))).toBeNull();
  expect(rdpApi.connect).toHaveBeenCalledOnce();
  page.unmount();
});

it.each([false, true])(
  "uses the submitted draft exactly once (temporary endpoint: %s)",
  async (temporary) => {
    const { connect, page } = await preview();
    if (temporary)
      fireEvent.change(screen.getByLabelText("Host"), { target: { value: "temporary.invalid" } });
    fireEvent.change(screen.getByDisplayValue("OFFICE"), { target: { value: "QA" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "typed-fixture" } });
    act(() => useSsh.setState({ connectingHostIds: ["b"] }));
    fireEvent.click(connect);
    await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledOnce(), { timeout: 3000 });
    const request = vi.mocked(rdpApi.connect).mock.calls[0]![0];
    expect(request).toMatchObject({
      host: temporary ? "temporary.invalid" : "a.example.invalid",
      port: 3389,
      username: "qa",
      domain: "QA",
      password: "typed-fixture",
    });
    expect(request.hostId).toBe(temporary ? undefined : "a");
    expect(desktopHostProfile).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "load" }),
    );
    if (temporary) expect(desktopHostProfile).toHaveBeenCalledOnce();
    else
      expect(desktopHostProfile).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: "save", password: "typed-fixture" }),
      );
    expect(useWorkspace.getState().tabs).toMatchObject([{ kind: "rdp" }]);
    expect(JSON.stringify(useWorkspace.getState().tabs)).not.toContain("typed-fixture");
    page.unmount();
  },
);

it("keeps a cleared password empty in the same Host layout after Connect", async () => {
  const { connect, page } = await preview();
  const password = screen.getByLabelText("Password");
  fireEvent.change(password, { target: { value: "temporary" } });
  fireEvent.change(password, { target: { value: "" } });
  fireEvent.click(connect);
  await waitFor(() => expect(rdpApi.probe).toHaveBeenCalledOnce(), { timeout: 3000 });
  expect(desktopHostProfile).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
  expect(screen.getByLabelText("Password").closest(".host-page")).toBeTruthy();
  expect(rdpApi.connect).not.toHaveBeenCalled();
  page.unmount();
});

it("clears the Host password across a security generation change", async () => {
  const { page } = await preview();
  try {
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "temporary" } });
    act(() => useSecurity.setState({ status: { locked: true, generation: 10 } as SecurityStatus }));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", true);
  } finally {
    page.unmount();
    useSecurity.setState({ status: null });
  }
});

it("uses the same detail form and replaceable preview for VNC", async () => {
  const { connect, page } = await preview("vnc");
  expect(screen.queryByRole("button", { name: i18n.t("rdp.advancedSettings") })).toBeNull();
  expect(vnc.open).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(i18n.t("vnc.password")), {
    target: { value: "vnc-fixture" },
  });
  fireEvent.click(connect);
  await waitFor(() => expect(vnc.open).toHaveBeenCalledOnce(), { timeout: 3000 });
  expect(vnc.start).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    expect.objectContaining({ credentials: { username: "qa", password: "vnc-fixture" } }),
  );
  expect(desktopHostProfile).toHaveBeenCalledOnce();
  expect(useWorkspace.getState().tabs).toMatchObject([{ kind: "vnc", hostId: "a" }]);
  page.unmount();
});

it("projects only display metadata and rotates target incarnations across edits/deletion/recreation", () => {
  const injected = {
    ...host("a"),
    password: "secret",
    passphrase: "secret",
    credentials: { ref: "keychain" },
    connectionRoute: { proxyPassword: "secret" },
  };
  expect(projectHost(injected)).toEqual(host("a"));
  const index = createHostTargetIndex(),
    first = index([host("a")]).a!;
  expect(index([{ ...host("a") }]).a).toEqual(first);
  const edited = index([{ ...host("a"), host: "other.invalid" }]).a!;
  expect(edited.revision).not.toBe(first.revision);
  index([]);
  expect(index([host("a")]).a!.revision).not.toBe(first.revision);
  const data = hostPanelSource.snapshot();
  expect(JSON.parse(JSON.stringify(data))).toEqual(data);
  expect(Object.keys(data)).not.toContain("credentials");
});
it("rejects stale target mutations, revalidates after revealing main and never edits source-owned hosts", async () => {
  const target = hostPanelSource.snapshot().hostTargets.a!;
  const favorite = vi.fn();
  useHosts.setState({ toggleFavorite: favorite });
  useHosts.setState({ hosts: [{ ...host("a"), host: "new.invalid" }] });
  await expect(executeHostPanelCommand({ operation: "favorite", host: target })).rejects.toThrow(
    "pluginView.hostChanged",
  );
  expect(favorite).not.toHaveBeenCalled();
  const current = hostPanelSource.snapshot().hostTargets.a!,
    open = vi.fn();
  useDialogs.setState({ openHost: open });
  await expect(
    executeHostPanelCommand({ operation: "edit", host: current }, async () => {
      useHosts.setState({ hosts: [] });
    }),
  ).rejects.toThrow("pluginView.hostChanged");
  expect(open).not.toHaveBeenCalled();
  useHosts.setState({
    hosts: [
      {
        ...host("a"),
        source: {
          pluginId: "source",
          pluginName: "Source",
          id: "s",
          entryId: "a",
          label: "Source",
        },
      },
    ],
  });
  await expect(
    executeHostPanelCommand({
      operation: "favorite",
      host: hostPanelSource.snapshot().hostTargets.a!,
    }),
  ).rejects.toThrow();
  expect(favorite).not.toHaveBeenCalled();
});
it("revalidates destructive confirmation after the main-owned dialog is opened", async () => {
  const target = hostPanelSource.snapshot().hostTargets.a!;
  const remove = vi.fn(async () => true);
  useHosts.setState({ deleteHost: remove });
  await executeHostPanelCommand({ operation: "delete", host: target });
  const dialog = useDialogs.getState().dialog;
  expect(dialog.kind).toBe("confirm");
  useHosts.setState({ hosts: [{ ...host("a"), username: "different" }] });
  if (dialog.kind === "confirm")
    await expect(dialog.onConfirm()).rejects.toThrow("pluginView.hostChanged");
  expect(remove).not.toHaveBeenCalled();
});
it("uses projected hosts and bounded lease actions without hydrating writable satellite stores", async () => {
  const data = hostPanelSource.snapshot();
  useHosts.setState({ hosts: [], groups: [] });
  const action = vi.fn(async () => true),
    client = { action } as unknown as PanelWindowClient;
  const lease = { panelId: "hosts", windowId: "satellite", generation: 5 };
  render(
    <PanelInteractionScope value={{ client, lease, staged: false }}>
      <HostPanelScope data={data} requireRemote>
        <HostTree />
      </HostPanelScope>
      <ContextMenuHost />
    </PanelInteractionScope>,
  );
  expect(screen.getByText("Host a")).toBeTruthy();
  fireEvent.contextMenu(document.querySelector('[data-host-id="a"]')!);
  fireEvent.click(screen.getByRole("menuitem", { name: "Add to favorites" }));
  await waitFor(() =>
    expect(action).toHaveBeenCalledWith(lease, {
      kind: "hosts",
      command: { operation: "favorite", host: data.hostTargets.a! },
    }),
  );
  expect(useHosts.getState().hosts).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Columns" }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Table view" }));
  expect(action).toHaveBeenCalledWith(lease, {
    kind: "hosts",
    command: { operation: "view", view: "table" },
  });
});
it("preserves search, collapsed groups and focused row through native capture/restore", async () => {
  useHosts.setState({ hosts: [{ ...host("a"), groupId: "g" }, host("b")] });
  const data = hostPanelSource.snapshot(),
    source = createPanelViewState();
  const frame = (controller: typeof source) => (
    <PanelViewStateScope controller={controller}>
      <HostPanelScope data={data}>
        <HostTree />
      </HostPanelScope>
    </PanelViewStateScope>
  );
  const view = render(frame(source));
  fireEvent.click(screen.getByRole("button", { name: /Group QA/ }));
  const search = screen.getByRole("combobox", { name: "Search hosts" });
  fireEvent.change(search, { target: { value: "QA" } });
  fireEvent.click(screen.getByRole("button", { name: /Group QA/ }));
  const tree = screen.getByRole("tree");
  fireEvent.keyDown(tree, { key: "ArrowDown" });
  const captured = await source.captureAsync();
  expect(captured.fields).toMatchObject({
    "hosts.query": "QA",
    "hosts.collapsed": ["g"],
    "hosts.searchCollapse": { query: "QA", ids: ["g"] },
    "hosts.focus": "b",
  });
  view.unmount();
  const destination = createPanelViewState(JSON.parse(JSON.stringify(captured)));
  render(frame(destination));
  expect((screen.getByRole("combobox", { name: "Search hosts" }) as HTMLInputElement).value).toBe(
    "QA",
  );
  expect(document.querySelector('[data-host-id="a"]')).toBeNull();
  expect(screen.getByRole("tree").getAttribute("aria-activedescendant")).toBe("host-b");
});
it("keeps an import/export modal owned by main when the list is removed", async () => {
  const view = render(
    <>
      <HostPanelDialogs />
      <HostTree />
    </>,
  );
  await act(() => executeHostPanelCommand({ operation: "exportAll" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  view.rerender(<HostPanelDialogs />);
  expect(screen.getByRole("dialog")).toBeTruthy();
  useHostTransfer.getState().close();
});
it("refuses staged and miscomposed remote commands rather than falling back to writable main stores", async () => {
  const data = hostPanelSource.snapshot(),
    favorite = vi.fn();
  useHosts.setState({ toggleFavorite: favorite });
  const client = { action: vi.fn(async () => true) } as unknown as PanelWindowClient;
  const view = render(
    <PanelInteractionScope value={{ client, staged: true }}>
      <HostPanelScope data={data} requireRemote>
        <HostTree />
      </HostPanelScope>
      <ContextMenuHost />
    </PanelInteractionScope>,
  );
  fireEvent.contextMenu(document.querySelector('[data-host-id="a"]')!);
  fireEvent.click(screen.getByRole("menuitem", { name: "Add to favorites" }));
  await act(async () => {});
  expect(client.action).not.toHaveBeenCalled();
  expect(favorite).not.toHaveBeenCalled();
  view.rerender(
    <>
      <HostPanelScope data={data} requireRemote>
        <HostTree />
      </HostPanelScope>
      <ContextMenuHost />
    </>,
  );
  fireEvent.contextMenu(document.querySelector('[data-host-id="a"]')!);
  fireEvent.click(screen.getByRole("menuitem", { name: "Add to favorites" }));
  await act(async () => {});
  expect(favorite).not.toHaveBeenCalled();
});
