import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n/i18n";

import { useHostDecorations } from "@/store/hosts/hostDecorations";

import { usePlugins } from "@/store/plugins";

import { indexHostDecorations } from "@/lib/plugins/hosts/hostList";

import { useHostColumns } from "@/store/hosts/hostColumns";

import { GROUP_MIME, HostTree } from "@/components/layout/hosts/HostTree";
import { HOST_MIME } from "@/components/layout/hosts/HostRow";

import type { Group, Host } from "@/lib/api/types";

import { useDialogs } from "@/store/ui/dialogs";

import { useHosts } from "@/store/hosts/hosts";

import { useWorkspace } from "@/store/workspace";

import { useSettings } from "@/store/preferences/settings";
import { useNavigation } from "@/store/workspace/navigation";
import { forwardingSourceIds } from "@/features/forwarding/data/sources";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import { api } from "@/lib/api/ipc";
import { habitStorage } from "@/lib/habits/storage";

import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

import { useContextMenu } from "@/store/ui/contextMenu";

import { ContextMenuHost } from "@/components/ui/overlay/ContextMenu";

import { connectHostDirectly } from "@/lib/session/connections/connectHost";

vi.mock("@/lib/session/connections/connectHost", () => ({
  connectHostDirectly: vi.fn(async () => undefined),
}));

const host = (id: string, name: string, sortOrder: number): Host => ({
  id,
  groupId: null,
  name,
  host: `${id}.example.com`,
  port: 22,
  username: "root",
  authMethod: "password",
  keyPath: null,
  favorite: false,
  color: null,
  tags: [],
  note: null,
  sortOrder,
  lastUsedAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const group = (id: string, parentId: string | null = null): Group => ({
  id,
  name: id,
  parentId,
  sortOrder: 0,
  createdAt: 0,
  updatedAt: 0,
});

const openHostDetails = useWorkspace.getState().openHost;

beforeEach(() => {
  habitStorage.removeItem("tunnelde.forwarding.sources");
  habitStorage.removeItem("tunnelde.forwarding.sourceMap");
  usePlugins.setState({ items: [] });
  useHostDecorations.setState({ revision: -1, byHost: new Map() });
  useHostColumns.setState({ revision: -1, columns: [] });
  useContextMenu.setState({ menu: null });
  useHosts.setState({ hosts: [host("a", "alpha", 0), host("b", "beta", 1)], groups: [] });
  useDialogs.setState({
    openGroup: vi.fn(),
    openConnect: vi.fn(),
    confirm: vi.fn(),
  });
  vi.mocked(connectHostDirectly).mockClear();
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, hostDirectConnect: false } });
  useWorkspace.setState({
    openHost: openHostDetails,
    tabs: [],
    panes: [{ id: "pane-1", tabIds: [], activeId: null }],
    activePaneId: "pane-1",
    activeId: null,
    split: null,
  });
  useForwardingHosts.setState({ hosts: [], loaded: true, loading: false });
  vi.spyOn(api, "forwardingHostImport").mockResolvedValue(host("forward-a", "alpha", 0));
});
describe("HostTree keyboard navigation", () => {
  it("completes tags by keyboard, combines them with text, and dismisses suggestions with Escape", () => {
    useHosts.setState({
      hosts: [
        { ...host("a", "alpha", 0), tags: ["PublicNet"] },
        { ...host("b", "beta", 1), tags: ["PublicNet"] },
      ],
    });
    render(<HostTree />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "alpha @tag:PublicNet" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect((input as HTMLInputElement).value).toBe("alpha @tag:PublicNet");
    expect(screen.getAllByRole("treeitem")).toHaveLength(1);
    fireEvent.change(input, { target: { value: "@tag:Pub" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect((input as HTMLInputElement).value).toBe("@tag:Pub");
  });

  it("keeps creation actions in the header and search below without repeating app branding", () => {
    const { container } = render(<HostTree />);
    const toolbar = screen.getByRole("toolbar", { name: "Hosts" });
    expect(toolbar.contains(screen.getByRole("combobox"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Add host" }));
    expect(useWorkspace.getState().tabs.some((t) => t.hostEdit)).toBe(false);
    expect(screen.getByRole("menuitem", { name: "Import SSH config" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Import Tunnelde hosts" })).toBeTruthy();
    expect(
      screen
        .getByRole("menuitem", { name: "Import Tunnelde hosts" })
        .querySelector(".lucide-file-input"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Export hosts" }).querySelector(".lucide-file-output"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "New host" }));
    expect(useWorkspace.getState().tabs.filter((t) => t.hostEdit)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "New group" }));
    expect(useDialogs.getState().openGroup).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Tunnelde")).toBeNull();
    expect(container.querySelector(".sidebar__foot")).toBeNull();
  });

  it("moves the active row with the arrow keys and opens it with Enter", () => {
    render(<HostTree />);

    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(tree.getAttribute("aria-activedescendant")).toBe("host-a");

    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(tree.getAttribute("aria-activedescendant")).toBe("host-b");

    fireEvent.keyDown(tree, { key: "Enter" });
    expect(useWorkspace.getState().tabs).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "host", hostId: "b" })]),
    );
    expect(useDialogs.getState().openConnect).not.toHaveBeenCalled();
  });

  it("wraps to the last row when nothing is selected yet", () => {
    render(<HostTree />);
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowUp" });
    expect(tree.getAttribute("aria-activedescendant")).toBe("host-b");

    fireEvent.keyDown(tree, { key: "Home" });
    expect(tree.getAttribute("aria-activedescendant")).toBe("host-a");
  });

  it("disables drag reordering when the list is filtered", () => {
    render(<HostTree />);
    expect(
      screen.getAllByRole("treeitem").every((row) => row.getAttribute("draggable") === "true"),
    ).toBe(true);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "alpha" } });
    expect(screen.getAllByRole("treeitem")).toHaveLength(1);
    expect(screen.getByRole("treeitem").getAttribute("draggable")).toBe("false");
  });

  it("persists sibling folder drops through the host panel command", async () => {
    useHosts.setState({ groups: [group("First"), group("Second")] });
    const persist = vi.spyOn(api, "groupsReorder").mockResolvedValue(undefined);
    render(<HostTree />);
    const row = screen.getByRole("button", { name: /^First / });
    const dataTransfer = {
      setData: vi.fn(),
      getData: (type: string) => (type === GROUP_MIME ? "First" : ""),
      types: [GROUP_MIME],
      effectAllowed: "none",
    };
    expect(row.getAttribute("draggable")).toBe("true");
    fireEvent.dragStart(row, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledWith(GROUP_MIME, "First");
    fireEvent.drop(screen.getByRole("button", { name: /^Second / }), { dataTransfer, clientY: 1 });
    await waitFor(() => expect(persist).toHaveBeenCalledWith(["Second", "First"]));
    expect(useHosts.getState().groups.map((group) => group.id)).toEqual(["Second", "First"]);
  });

  it("keeps nested host and folder drag payloads from bubbling to ancestor rows", () => {
    useHosts.setState({
      groups: [group("Parent"), group("Child", "Parent")],
      hosts: [{ ...host("nested", "Nested", 0), groupId: "Child" }],
    });
    render(<HostTree />);
    const dataTransfer = { setData: vi.fn(), effectAllowed: "none" };

    fireEvent.dragStart(screen.getByRole("treeitem"), { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenLastCalledWith(HOST_MIME, "nested");

    dataTransfer.setData.mockClear();
    fireEvent.dragStart(screen.getByRole("button", { name: /^Child / }), { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenLastCalledWith(GROUP_MIME, "Child");
  });

  it("scrolls the keyboard target into view", () => {
    const scroll = vi.fn();
    render(<HostTree />);
    const rows = screen.getAllByRole("treeitem");
    rows[1]!.scrollIntoView = scroll;
    fireEvent.keyDown(screen.getByRole("tree"), { key: "End" });
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("opens host details on a single click and connects on double click", () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, hostDirectConnect: false } });
    render(<HostTree />);
    const row = screen.getAllByRole("treeitem")[0]!;
    fireEvent.click(row, { detail: 1 });
    expect(row.getAttribute("aria-selected")).toBe("true");
    expect(useWorkspace.getState().tabs.some((tab) => tab.kind === "host")).toBe(true);
    fireEvent.click(row, { detail: 2 });
    fireEvent.doubleClick(row, { detail: 2 });
    expect(useDialogs.getState().openConnect).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "a" }),
      "terminal",
    );
  });

  it.each(["terminal", "edit"] as const)("uses the configured %s single-click action", (action) => {
    vi.useFakeTimers();
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, hostActivation: action, hostDirectConnect: false },
    });
    render(<HostTree />);
    fireEvent.click(screen.getAllByRole("treeitem")[0]!, { detail: 1 });
    vi.advanceTimersByTime(300);
    if (action === "terminal") expect(useDialogs.getState().openConnect).toHaveBeenCalledTimes(1);
    else expect(useWorkspace.getState().tabs.filter((t) => t.hostEdit)).toHaveLength(1);
    vi.useRealTimers();
  });

  it("cancels a pending configured single-click action when double clicking", () => {
    vi.useFakeTimers();
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, hostActivation: "edit", hostDirectConnect: false },
    });
    render(<HostTree />);
    const row = screen.getAllByRole("treeitem")[0]!;
    fireEvent.click(row, { detail: 1 });
    fireEvent.click(row, { detail: 2 });
    fireEvent.doubleClick(row, { detail: 2 });
    vi.advanceTimersByTime(300);
    expect(useWorkspace.getState().tabs.some((t) => t.hostEdit)).toBe(false);
    expect(useDialogs.getState().openConnect).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("does not activate a host when double clicking its action button", () => {
    render(<HostTree />);
    const button = screen.getAllByRole("button", { name: "More" })[0]!;
    fireEvent.click(button, { detail: 1 });
    fireEvent.click(button, { detail: 2 });
    fireEvent.doubleClick(button, { detail: 2 });
    expect(useDialogs.getState().openConnect).not.toHaveBeenCalled();
    expect(useWorkspace.getState().tabs).toEqual([]);
  });

  it("uses direct connection for double click and Enter when enabled", () => {
    useSettings.setState({ settings: DEFAULT_SETTINGS });
    render(<HostTree />);
    const row = screen.getAllByRole("treeitem")[0]!;
    fireEvent.click(row, { detail: 1 });
    fireEvent.click(row, { detail: 2 });
    expect(connectHostDirectly).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "a" }),
    );
    expect(useDialogs.getState().openConnect).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("tree"), { key: "Enter" });
    expect(useWorkspace.getState().tabs.some((tab) => tab.kind === "host")).toBe(true);
  });

  it("renders the same actions, icons and separators for right click and the ellipsis", () => {
    render(
      <>
        <HostTree />
        <ContextMenuHost />
      </>,
    );
    fireEvent.contextMenu(screen.getAllByRole("treeitem")[0]!, { clientX: 20, clientY: 30 });
    const actions = () =>
      screen.getAllByRole("menuitem").map((item) => ({
        label: item.getAttribute("aria-label"),
        icon: item.querySelector("svg")?.getAttribute("class") ?? null,
        separatorBefore: item.previousElementSibling?.getAttribute("role") === "separator",
      }));
    const rightClickItems = actions();
    expect(rightClickItems.some((item) => item.icon !== null)).toBe(true);
    fireEvent.keyDown(screen.getAllByRole("menuitem")[0]!, { key: "Escape" });
    fireEvent.click(screen.getAllByRole("button", { name: "More" })[0]!);
    expect(actions()).toEqual(rightClickItems);
  });

  it("groups host actions consistently in context and ellipsis menus", () => {
    render(<HostTree />);
    fireEvent.contextMenu(screen.getAllByRole("treeitem")[0]!, { clientX: 20, clientY: 30 });
    const items = useContextMenu.getState().menu!.items;
    expect(items).toHaveLength(13);
    expect(items.flatMap((item, index) => (item.separatorBefore ? [index] : []))).toEqual([
      4, 9, 12,
    ]);
    fireEvent.click(screen.getAllByRole("button", { name: "More" })[0]!);
    expect(screen.getAllByRole("menuitem")).toHaveLength(13);
    expect(screen.getAllByRole("separator")).toHaveLength(3);
    fireEvent.keyDown(screen.getAllByRole("menuitem")[0]!, { key: "Escape" });
    expect(useDialogs.getState().openConnect).not.toHaveBeenCalled();
  });

  it("imports a saved SSH host into forwarding as an independent copy", async () => {
    render(
      <>
        <HostTree />
        <ContextMenuHost />
      </>,
    );
    fireEvent.contextMenu(screen.getAllByRole("treeitem")[0]!, { clientX: 20, clientY: 30 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Import SSH host" }));
    await waitFor(() => expect(useForwardingHosts.getState().hosts).toHaveLength(1));
    expect(forwardingSourceIds()).toEqual(["a"]);
    expect(useHosts.getState().hosts.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(useNavigation.getState().forwardingTarget).toBeNull();
    expect(useWorkspace.getState().tabs).toContainEqual(
      expect.objectContaining({ kind: "forwardingHost", forwardingHostId: "forward-a" }),
    );
  });
});

it("decorations preserve host identity, address and actions while changes update mounted rows", () => {
  const source = {
    id: "health",
    pluginId: "plugin",
    pluginName: "Health provider",
    priority: 10,
    decorations: [
      {
        hostId: "a",
        badge: "Ready",
        description: "Healthy",
        tooltip: null,
        icon: "server" as const,
        tone: "success" as const,
      },
    ],
  };
  useHostDecorations.setState({ revision: 1, byHost: indexHostDecorations([source]) });
  const { container, rerender } = render(<HostTree />);
  const row = container.querySelector('[data-host-id="a"]')!;
  expect(row.querySelector(".host-row__name")!.textContent).toBe("alpha");
  expect(row.querySelector(".host-row__meta")!.textContent).toContain("a.example.com");
  expect(row.querySelector(".host-row__actions")).not.toBeNull();
  expect(row.querySelector(".host-decoration__badge")!.textContent).toBe("Ready");
  act(() => {
    useHostDecorations.setState({ revision: 2, byHost: new Map() });
  });
  rerender(<HostTree />);
  expect(row.querySelector(".host-decoration__badge")).toBeNull();
  expect(row.querySelector(".host-row__name")!.textContent).toBe("alpha");
});
