import { act, fireEvent, render, screen } from "@testing-library/react";

import { beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n/i18n";

import { useHostDecorations } from "@/store/hosts/hostDecorations";

import { usePlugins } from "@/store/plugins";

import { plugin } from "../../../fixtures/plugins";

import { useHostColumns } from "@/store/hosts/hostColumns";

import { defaultHostListPreferences, indexHostColumns } from "@/lib/hosts/columns";

import * as decorations from "@/components/layout/hosts/HostDecorations";
import { HostTree } from "@/components/layout/hosts/HostTree";

import type { Group, Host } from "@/lib/api/types";

import { useDialogs } from "@/store/ui/dialogs";

import { useHosts } from "@/store/hosts/hosts";

import { useWorkspace } from "@/store/workspace";

import { useSettings } from "@/store/preferences/settings";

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
  protocol: "ssh",
  username: "root",
  authMethod: "password",
  keyPath: null,
  serialDevice: null,
  baudRate: null,
  serialOptions: null,
  favorite: false,
  color: null,
  tags: [],
  note: null,
  sortOrder,
  lastUsedAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const openHostDetails = useWorkspace.getState().openHost;

const group = (id: string, parentId: string | null = null): Group => ({
  id,
  name: id,
  parentId,
  sortOrder: 0,
  createdAt: 0,
  updatedAt: 0,
});

beforeEach(() => {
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
});
describe("HostTree keyboard navigation", () => {
  it.each(["tree", "table"] as const)("only redraws rows that change focus in %s view", (view) => {
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, hostList: { ...defaultHostListPreferences(), view } },
    });
    useHosts.setState({ hosts: Array.from({ length: 50 }, (_, i) => host(`${i}`, `Row ${i}`, i)) });
    const icon = vi.spyOn(decorations, "HostDecorationIcon");
    try {
      render(<HostTree />);
      const tree = screen.getByRole(view === "tree" ? "tree" : "treegrid");
      fireEvent.keyDown(tree, { key: "Home" });
      icon.mockClear();
      fireEvent.keyDown(tree, { key: "ArrowDown" });
      expect(tree.getAttribute("aria-activedescendant")).toBe("host-1");
      expect(icon).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Row 0").closest(".host-row")?.getAttribute("aria-selected")).toBe(
        "false",
      );
      expect(screen.getByText("Row 1").closest(".host-row")?.getAttribute("aria-selected")).toBe(
        "true",
      );
    } finally {
      icon.mockRestore();
    }
  });

  it.each(["tree", "table"] as const)(
    "connects on double click without starting native text selection in %s view",
    (view) => {
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          hostDirectConnect: false,
          hostList: { ...defaultHostListPreferences(), view },
        },
      });
      render(<HostTree />);
      let name = screen.getByText("alpha");
      expect(fireEvent.mouseDown(name, { button: 0, detail: 1 })).toBe(true);
      fireEvent.click(name, { detail: 1 });
      expect(useWorkspace.getState().tabs.some((tab) => tab.hostId === "a")).toBe(true);
      name = screen.getByText("alpha");
      expect(fireEvent.mouseDown(name, { button: 0, detail: 2 })).toBe(false);
      fireEvent.click(name, { detail: 2 });
      fireEvent.doubleClick(name, { detail: 2 });
      expect(useDialogs.getState().openConnect).toHaveBeenCalledTimes(1);
      expect(useDialogs.getState().openConnect).toHaveBeenCalledWith(
        expect.objectContaining({ id: "a" }),
        "terminal",
      );
      expect(fireEvent.mouseDown(name, { button: 2, detail: 2 })).toBe(true);
      const button = name.closest(".host-row")!.querySelector("button")!;
      expect(fireEvent.mouseDown(button, { button: 0, detail: 2 })).toBe(true);
    },
  );

  it("starts a fresh click sequence when filtering remounts the same host", () => {
    render(<HostTree />);
    const search = screen.getByRole("combobox");
    const original = screen.getByText("alpha");
    fireEvent.click(original, { detail: 1 });
    fireEvent.change(search, { target: { value: "beta" } });
    expect(original.isConnected).toBe(false);
    fireEvent.change(search, { target: { value: "" } });
    const replacement = screen.getByText("alpha");
    expect(fireEvent.mouseDown(replacement, { button: 0, detail: 2 })).toBe(true);
    fireEvent.click(replacement, { detail: 2 });
    expect(useDialogs.getState().openConnect).not.toHaveBeenCalled();
    fireEvent.click(replacement, { detail: 3 });
    expect(useDialogs.getState().openConnect).toHaveBeenCalledOnce();
  });

  function expectHostClicksStayOnRow(view: "tree" | "table") {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        hostDirectConnect: false,
        hostList: { ...defaultHostListPreferences(), view },
      },
    });
    render(<HostTree />);
    const first = screen.getByText("alpha");
    const second = screen.getByText("beta");
    fireEvent.click(first, { detail: 1 });
    const allowedMouseDown = fireEvent.mouseDown(second, { button: 0, detail: 2 });
    fireEvent.click(second, { detail: 2 });
    fireEvent.doubleClick(second, { detail: 2 });
    const connect = useDialogs.getState().openConnect;
    expect(connect).not.toHaveBeenCalled();
    expect(allowedMouseDown).toBe(true);
    expect(
      useWorkspace.getState().tabs.find(({ id }) => id === useWorkspace.getState().activeId),
    ).toMatchObject({ hostId: "b" });

    // The native click count can keep increasing after the change of row.
    expect(fireEvent.mouseDown(second, { button: 0, detail: 3 })).toBe(false);
    fireEvent.click(second, { detail: 3 });
    fireEvent.click(second, { detail: 4 });
    expect(connect).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "b" }),
      "terminal",
    );
  }

  it("treats rapid clicks on different hosts as separate selections in tree view", () =>
    expectHostClicksStayOnRow("tree"));

  it("treats rapid clicks on different hosts as separate selections in table view", () =>
    expectHostClicksStayOnRow("table"));

  it("applies visible native/plugin columns and their order to every tree level", () => {
    useHosts.setState({
      groups: [group("Root")],
      hosts: [
        { ...host("a", "alpha", 0), groupId: "Root" },
        { ...host("b", "beta", 1), favorite: true },
      ],
    });
    useHostColumns.setState({
      columns: indexHostColumns([
        {
          pluginId: "inventory",
          pluginName: "Inventory",
          id: "cost",
          label: "Cost",
          type: "number",
          cells: [
            { hostId: "a", value: 0 },
            { hostId: "b", value: 10 },
          ],
        },
        {
          pluginId: "inventory",
          pluginName: "Inventory",
          id: "managed",
          label: "Managed",
          type: "boolean",
          cells: [{ hostId: "a", value: false }],
        },
      ]),
    });
    const preferences = {
      ...defaultHostListPreferences(),
      order: ["name", "plugin/inventory/cost", "user", "address"],
      hidden: ["address", "port", "group"],
    };
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, hostList: preferences } });
    render(<HostTree />);
    const fields = (id: string) =>
      Array.from(document.querySelectorAll(`[data-host-id="${id}"] [data-host-field]`)).map(
        (field) => field.getAttribute("data-host-field"),
      );
    expect(fields("a")).toEqual([
      "plugin/inventory/cost",
      "user",
      "protocol",
      "plugin/inventory/managed",
    ]);
    expect(fields("b")).toEqual(["plugin/inventory/cost", "user", "protocol"]);
    expect(
      document.querySelector('[data-host-id="a"] [data-host-field="plugin/inventory/cost"]')
        ?.textContent,
    ).toContain("0");
    expect(
      document.querySelector('[data-host-id="a"] [data-host-field="plugin/inventory/managed"]')
        ?.textContent,
    ).toContain("No");
    act(() =>
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          hostList: {
            ...preferences,
            hidden: ["user", "port", "group", "plugin/inventory/cost", "plugin/inventory/managed"],
          },
        },
      }),
    );
    expect(fields("a")).toEqual(["address", "protocol"]);
    expect(fields("b")).toEqual(["address", "protocol"]);
  });

  it("keeps field visibility after view changes and leaves a name-only tree compact", () => {
    const preferences = {
      ...defaultHostListPreferences(),
      hidden: ["address", "protocol", "user", "port", "group"],
    };
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, hostList: preferences } });
    render(<HostTree />);
    expect(document.querySelector(".host-row__meta")).toBeNull();
    act(() =>
      useSettings.setState({
        settings: { ...DEFAULT_SETTINGS, hostList: { ...preferences, view: "table" } },
      }),
    );
    expect(screen.getAllByRole("columnheader")).toHaveLength(1);
    act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, hostList: preferences } }));
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
    expect(document.querySelector(".host-row__meta")).toBeNull();
  });

  it("only shows No matches after the last matching source host disappears", () => {
    useHosts.getState().setSourceHosts([
      {
        ...host("source:one", "Dynamic node", 0),
        source: {
          pluginId: "inventory",
          pluginName: "Inventory",
          id: "cloud",
          label: "Cloud",
          entryId: "one",
        },
      },
    ]);
    render(<HostTree />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "@source:cloud" } });
    expect(screen.getByText("Dynamic node")).toBeTruthy();
    expect(screen.queryByText("No matches")).toBeNull();
    act(() => useHosts.getState().setSourceHosts([]));
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("shows source identity and provides connection and save-copy actions without saved-host mutations", () => {
    const discovered: Host = {
      ...host("source:digest", "Dynamic node", 0),
      source: {
        pluginId: "inventory",
        pluginName: "Inventory",
        id: "cloud",
        label: "Cloud nodes",
        entryId: "one",
      },
    };
    useHosts.getState().setSourceHosts([discovered]);
    render(
      <>
        <HostTree />
        <ContextMenuHost />
      </>,
    );
    expect(screen.getByText("Cloud nodes · Inventory")).toBeTruthy();
    const row = document.querySelector('[data-host-id="source:digest"]')!;
    expect(row.getAttribute("draggable")).toBe("false");
    fireEvent.contextMenu(row);
    expect(screen.getByRole("menuitem", { name: "Save as my host" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Connect" }));
    expect(useDialogs.getState().openConnect).toHaveBeenCalledWith(discovered, "terminal");
  });
  it("renders typed plugin table cells, follows sorting with keyboard navigation and keeps the same host actions", async () => {
    const preferences = defaultHostListPreferences();
    preferences.view = "table";
    preferences.sort = { key: "plugin/inventory/cost", direction: "asc" };
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, hostDirectConnect: false, hostList: preferences },
    });
    useHostColumns.setState({
      columns: indexHostColumns([
        {
          pluginId: "inventory",
          pluginName: "Inventory",
          id: "cost",
          label: "Budget",
          type: "number",
          cells: [
            { hostId: "a", value: 10 },
            { hostId: "b", value: 0 },
          ],
        },
      ]),
    });
    render(<HostTree />);
    const grid = screen.getByRole("treegrid");
    expect(
      Array.from(grid.querySelectorAll("[data-host-id]")).map((row) =>
        row.getAttribute("data-host-id"),
      ),
    ).toEqual(["b", "a"]);
    expect(screen.getByRole("columnheader", { name: /Budget/ }).getAttribute("aria-sort")).toBe(
      "ascending",
    );
    expect(screen.getByRole("gridcell", { name: "0" })).toBeTruthy();
    fireEvent.keyDown(grid, { key: "Home" });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(useWorkspace.getState().tabs.some((tab) => tab.hostId === "b")).toBe(true);
    const row = grid.querySelector('[data-host-id="a"]')!;
    fireEvent.click(row, { detail: 1 });
    fireEvent.click(row, { detail: 2 });
    expect(useDialogs.getState().openConnect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      "terminal",
    );
    act(() => useHostColumns.setState({ columns: [] }));
    expect(screen.queryByRole("columnheader", { name: /Budget/ })).toBeNull();
    expect(useSettings.getState().settings.hostList.sort).toEqual(preferences.sort);
    expect(screen.getAllByRole("row")).toHaveLength(3);
  });
  it("uses the same mandatory-@ search rules in the table and retains an empty-state add action", () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        hostList: { ...defaultHostListPreferences(), view: "table" },
      },
    });
    useHosts.setState({
      hosts: [{ ...host("a", "alpha", 0), tags: ["production"] }, host("b", "beta", 1)],
    });
    render(<HostTree />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "tag:production" } });
    expect(document.querySelectorAll("[data-host-id]")).toHaveLength(0);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "@tag:production" } });
    expect(document.querySelectorAll("[data-host-id]")).toHaveLength(1);
    act(() => useHosts.setState({ hosts: [] }));
    expect(screen.getAllByRole("button", { name: "New host" }).length).toBeGreaterThan(0);
  });
  it("adds attributed plugin actions to both pointer and more menus and removes them on uninstall", () => {
    const contribution = {
      ...plugin,
      commands: [{ id: "inspect", title: "Inspect host", hostMenu: true }],
      permissions: ["hosts.read"],
    };
    usePlugins.setState({ items: [contribution] });
    render(
      <>
        <HostTree />
        <ContextMenuHost />
      </>,
    );
    const row = screen.getAllByRole("treeitem")[0]!;
    fireEvent.contextMenu(row);
    const action = screen.getByRole("menuitem", { name: "Inspect host" });
    expect(action.textContent).toContain(plugin.name);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(row.querySelector("button")!);
    expect(screen.getByRole("menuitem", { name: "Inspect host" })).toBeTruthy();
    act(() => usePlugins.setState({ items: [] }));
    expect(screen.queryByRole("menuitem", { name: "Inspect host" })).toBeNull();
  });
  it("renders hosts at every group depth and counts all descendants", () => {
    useHosts.setState({
      groups: [
        group("Root"),
        group("Child", "Root"),
        group("Grandchild", "Child"),
        group("Leaf", "Grandchild"),
      ],
      hosts: [
        { ...host("deep", "Deep host", 0), groupId: "Leaf" },
        { ...host("root", "Root host", 1), groupId: "Root" },
      ],
    });
    render(<HostTree />);
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
    for (const name of ["Root", "Child", "Grandchild", "Leaf"]) {
      const row = screen.getByRole("button", { name: new RegExp(`^${name} `) });
      expect(row.querySelector(".group-row__count")?.textContent).toBe(name === "Root" ? "2" : "1");
    }
    const tree = screen.getByRole("tree");
    fireEvent.keyDown(tree, { key: "End" });
    expect(tree.getAttribute("aria-activedescendant")).toBe("host-deep");
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(useWorkspace.getState().tabs).toEqual(
      expect.arrayContaining([expect.objectContaining({ hostId: "deep" })]),
    );
  });

  it("reveals deep search matches while preserving normal collapsed groups", () => {
    useHosts.setState({
      groups: [group("Root"), group("Child", "Root"), group("Leaf", "Child"), group("Unrelated")],
      hosts: [{ ...host("deep", "Deep host", 0), groupId: "Leaf", tags: ["production"] }],
    });
    render(<HostTree />);
    fireEvent.click(screen.getByRole("button", { name: /^Root / }));
    expect(screen.queryByRole("treeitem")).toBeNull();
    const search = screen.getByRole("combobox");
    fireEvent.change(search, { target: { value: "@tag:production" } });
    expect(screen.getByRole("treeitem").textContent).toContain("Deep host");
    expect(screen.queryByRole("button", { name: /^Unrelated / })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Child / }));
    expect(screen.queryByRole("treeitem")).toBeNull();
    fireEvent.change(search, { target: { value: "Deep" } });
    expect(screen.getByRole("treeitem")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("button", { name: /^Root / }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(screen.queryByRole("treeitem")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Root / }));
    expect(screen.getByRole("treeitem")).toBeTruthy();
    fireEvent.change(search, { target: { value: "@tag:production" } });
    expect(screen.getByRole("treeitem")).toBeTruthy();
  });

  it("keeps hosts reachable when imported groups have missing or cyclic parents", () => {
    useHosts.setState({
      groups: [
        group("Orphan", "missing"),
        group("Cycle A", "Cycle B"),
        group("Cycle B", "Cycle A"),
      ],
      hosts: [
        { ...host("orphan", "Orphan host", 0), groupId: "Orphan" },
        { ...host("cycle", "Cycle host", 1), groupId: "Cycle B" },
        { ...host("missing", "Missing group host", 2), groupId: "missing" },
      ],
    });
    render(<HostTree />);
    expect(screen.getAllByRole("treeitem")).toHaveLength(3);
    expect(screen.getByRole("button", { name: /^Cycle A / })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Cycle B / })).toBeTruthy();
  });

  it("clears a hidden keyboard target when its ancestor is collapsed", () => {
    useHosts.setState({
      groups: [group("Root"), group("Child", "Root"), group("Leaf", "Child")],
      hosts: [
        { ...host("deep", "Deep host", 0), groupId: "Leaf" },
        host("ungrouped", "Ungrouped host", 1),
      ],
    });
    render(<HostTree />);
    const tree = screen.getByRole("tree");
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(tree.getAttribute("aria-activedescendant")).toBe("host-deep");
    fireEvent.click(screen.getByRole("button", { name: /^Child / }));
    expect(tree.hasAttribute("aria-activedescendant")).toBe(false);
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(useWorkspace.getState().tabs).toEqual(
      expect.arrayContaining([expect.objectContaining({ hostId: "ungrouped" })]),
    );
  });

  it("keeps tags in search suggestions and supports @tag filtering and one-click clear", () => {
    useHosts.setState({
      hosts: [
        { ...host("a", "alpha", 0), tags: ["PublicNet"] },
        { ...host("b", "beta", 1), tags: ["private"] },
      ],
    });
    const { container } = render(<HostTree />);
    expect(container.querySelector(".sidebar__tags")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
    const input = screen.getByRole("combobox", { name: "Search hosts" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "@" } });
    expect(screen.getAllByRole("option")).toHaveLength(9);
    expect(screen.getByRole("option", { name: /@tag:/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /PublicNet/ })).toBeNull();
    fireEvent.change(input, { target: { value: "@tag:PublicNet" } });
    expect(screen.getAllByRole("treeitem")).toHaveLength(1);
    expect(screen.getByRole("treeitem").textContent).toContain("alpha");
    fireEvent.click(screen.getByRole("button", { name: "Clear host search" }));
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
  });
});
