import i18n from "@/i18n/i18n";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
import "@/features/rdp/NativeRdpPage";
// Load the lazy workspace page before timing the Connect interaction.
import "@/features/hosts/detail/NativeHostPage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { desktopHostProfile } from "@/lib/api/desktopHosts";
import { HostTree } from "@/components/layout/hosts/HostTree";
import { DialogHost } from "@/features/dialogs/DialogHost";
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
  vi.mocked(desktopHostProfile)
    .mockReset()
    .mockResolvedValue({ password: null, options: { domain: "", display: "window" } });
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
  expect(desktopHostProfile).not.toHaveBeenCalled();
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
it.each(["ssh", "rdp", "vnc", "telnet", "serial"] as const)(
  "single click previews a read-only %s host and Edit opens the shared host editor",
  async (protocol) => {
    const item = { ...host("a"), protocol, authMethod: "agent" as const, keyPath: null };
    useHosts.setState({ hosts: [item] });
    const page = render(
      <>
        <HostTree />
        <TabContent />
        <WorkspaceContents />
      </>,
    );
    fireEvent.click(screen.getByText(item.name), { detail: 1 });
    const heading = await screen.findByRole("heading", { name: item.name });
    const details = heading.closest(".host-page")!;
    expect(details.querySelector("form, input, textarea, select, .desktop-login")).toBeNull();
    expect(details.querySelector(".host-head__meta")?.textContent).toContain(item.host);
    if (["rdp", "ssh", "vnc"].includes(protocol))
      expect(details.querySelector(".host-head__meta")?.textContent).toContain(item.username);
    if (protocol !== "rdp")
      expect(screen.queryByRole("button", { name: i18n.t("rdp.advancedSettings") })).toBeNull();
    expect(desktopHostProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("common.edit") }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toBeTruthy());
    expect(useWorkspace.getState().tabs).toMatchObject([
      { kind: "host", preview: false, hostEdit: { initial: { id: item.id } } },
    ]);
    page.unmount();
  },
);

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
  vi.mocked(desktopHostProfile).mockResolvedValue({
    password: "saved-fixture",
    options: {
      domain: protocol === "rdp" ? "OFFICE" : "",
      display: "window",
      clipboardSync: false,
    },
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
  expect(desktopHostProfile).not.toHaveBeenCalled();
  expect(rdpApi.probe).not.toHaveBeenCalled();
  expect(rdpApi.connect).not.toHaveBeenCalled();
  return { row, connect, page };
}

it("opens the RDP settings in the shared editor from a preview without connecting", async () => {
  const { page } = await preview();
  const dialogs = render(<DialogHost />);
  const label = i18n.t("rdp.advancedSettings");
  const open = screen.getByRole("button", { name: label });
  open.focus();
  fireEvent.click(open);
  const summary = await screen.findByText(label, { selector: "summary" });
  expect(summary.closest("details")?.open).toBe(true);
  expect(document.activeElement).toBe(summary);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(desktopHostProfile).toHaveBeenCalledExactlyOnceWith({
    action: "inspect",
    target: expect.objectContaining({ hostId: "a", protocol: "rdp" }),
  });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("common.cancel") }));
  expect(document.activeElement).toBe(open);
  fireEvent.click(screen.getByRole("button", { name: i18n.t("common.edit") }));
  const regular = await screen.findByText(label, { selector: "summary" });
  expect(regular.closest("details")?.open).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: i18n.t("common.cancel") }));
  expect(useWorkspace.getState().tabs).toMatchObject([{ kind: "host", preview: true }]);
  expect(rdpApi.probe).not.toHaveBeenCalled();
  expect(rdpApi.connect).not.toHaveBeenCalled();
  dialogs.unmount();
  page.unmount();
});

it("loads saved RDP options on connection and returns to the same host after cancellation", async () => {
  const { row, page } = await preview();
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
  await screen.findByRole("button", { name: i18n.t("rdp.advancedSettings") });
  await waitFor(() =>
    expect(useWorkspace.getState().tabs).toMatchObject([
      { kind: "host", hostId: "a", preview: true },
    ]),
  );
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(screen.queryByText(i18n.t("rdp.signIn"))).toBeNull();
  expect(rdpApi.connect).toHaveBeenCalledOnce();
  page.unmount();
});

it("asks only for missing credentials and cancels back to the saved host", async () => {
  const { page, connect } = await preview();
  vi.mocked(desktopHostProfile).mockResolvedValue({
    password: null,
    options: { domain: "OFFICE", display: "window" },
  });
  fireEvent.click(connect);
  const dialog = await screen.findByRole("dialog", { name: i18n.t("rdp.signIn") });
  expect(dialog.querySelector(".connect__target")?.textContent).toBe(
    "OFFICE\\qa@a.example.invalid:3389",
  );
  expect(dialog.querySelector(".connect__remember")).toBeTruthy();
  expect(dialog.contains(screen.getByLabelText("Password"))).toBe(true);
  expect(document.querySelector(".desktop-login")).toBeNull();
  for (const label of ["host.address", "host.port", "host.username", "rdp.domain"] as const)
    expect(screen.queryByLabelText(i18n.t(label))).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: i18n.t("common.cancel") }));
  await screen.findByRole("heading", { name: "Host a" });
  expect(rdpApi.connect).not.toHaveBeenCalled();
  expect(useWorkspace.getState().tabs).toMatchObject([{ kind: "host", hostId: "a" }]);
  page.unmount();
});

it("opens only the credentials prompt after certificate approval and submits once", async () => {
  const { page, connect } = await preview();
  vi.mocked(desktopHostProfile).mockResolvedValue({
    password: null,
    options: { domain: "OFFICE", display: "window" },
  });
  vi.mocked(rdpApi.probe).mockImplementation(async (id) => ({
    ...idle(id),
    status: "error",
    error: "rdp.certificateRequired",
    certificate: {
      host: "a.example.invalid",
      port: 3389,
      fingerprint: "SHA256:qa",
      previousFingerprint: null,
    },
  }));
  vi.spyOn(rdpApi, "trustCertificate").mockImplementation(async (id) => ({
    ...idle(id),
    revision: 2,
  }));
  fireEvent.click(connect);
  const trust = await screen.findByRole("button", { name: i18n.t("rdp.trustCertificate") });
  expect(screen.queryByLabelText("Password")).toBeNull();
  fireEvent.click(trust);
  const password = await screen.findByLabelText("Password");
  fireEvent.change(password, { target: { value: "test-only" } });
  fireEvent.keyDown(password, { key: "Enter", keyCode: 229 });
  expect(rdpApi.connect).not.toHaveBeenCalled();
  fireEvent.keyDown(password, { key: "Enter" });
  await waitFor(() =>
    expect(rdpApi.connect).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ domain: "OFFICE", username: "qa", password: "test-only" }),
    ),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  page.unmount();
});

it("replaces the VNC preview and loads credentials only on Connect", async () => {
  const { connect, page } = await preview("vnc");
  expect(vnc.open).not.toHaveBeenCalled();
  fireEvent.click(connect);
  await waitFor(() => expect(vnc.open).toHaveBeenCalledOnce(), { timeout: 3000 });
  expect(vnc.start).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    expect.objectContaining({ credentials: { username: "qa", password: "saved-fixture" } }),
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
  const current = hostPanelSource.snapshot().hostTargets.a!;
  await expect(
    executeHostPanelCommand({ operation: "edit", host: current }, async () => {
      useHosts.setState({ hosts: [] });
    }),
  ).rejects.toThrow("pluginView.hostChanged");
  expect(useWorkspace.getState().tabs.some((t) => t.hostEdit)).toBe(false);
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
  fireEvent.contextMenu(document.querySelector('[data-host-id="a"]')!);
  fireEvent.click(screen.getByRole("menuitem", { name: i18n.t("forward.importSshHost") }));
  await waitFor(() =>
    expect(action).toHaveBeenCalledWith(lease, {
      kind: "hosts",
      command: { operation: "importForwarding", host: data.hostTargets.a! },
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
