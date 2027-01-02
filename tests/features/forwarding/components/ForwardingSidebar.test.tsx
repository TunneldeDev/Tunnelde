import "@/i18n/i18n";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ContextMenuHost } from "@/components/ui/overlay/ContextMenu";
import { HOST_MIME } from "@/components/layout/hosts/HostRow";
import { GROUP_MIME } from "@/components/layout/hosts/HostGroupRow";
import { ForwardingPanelView } from "@/features/forwarding/components/ForwardingPanelView";
import { useForwardingColumns } from "@/features/forwarding/data/sidebarColumns";
import { indexSidebarForwarding } from "@/features/forwarding/runtime/sidebarForwardingData";
import type { ForwardInfo } from "@/features/forwarding/model/contract";
import type { Group } from "@/lib/api/types";
import type { ForwardingListHost } from "@/features/forwarding/model/sidebarHosts";
import { habitStorage } from "@/lib/habits/storage";
import { useSettings } from "@/store/preferences/settings";
import { useContextMenu } from "@/store/ui/contextMenu";

const hosts = [
  { id: "one", name: "Front end", groupId: "prod", host: "www.example.test", tags: ["Web"] },
  { id: "two", name: "Analytics", groupId: "db", host: "db.example.test", username: "admin" },
  { id: "three", name: "Bastion", groupId: "prod", favorite: true },
  { id: "four", name: "Test server", groupId: null },
].map((h): ForwardingListHost => ({
  username: "ops",
  host: "server.test",
  tags: [],
  port: 22,
  protocol: "ssh",
  ...h,
}));
const groups = [
  { id: "prod", name: "Production", parentId: null },
  { id: "db", name: "Data", parentId: "prod" },
  { id: "empty", name: "Laboratory", parentId: null },
] as Group[];
const rules = hosts.map((host, i): ForwardInfo => ({
  id: host.id,
  hostId: host.id,
  name: "Tunnel " + host.name,
  mode: "local",
  bindHost: "127.0.0.1",
  bindPort: 5000 + i,
  targetHost: "localhost",
  targetPort: 80,
  revision: "v1",
  sessionId: null,
  active: false,
}));
const proxies = [
  {
    id: "proxy",
    hostId: "two",
    name: "Mixed gateway",
    revision: "r1",
    ports: [7890],
    sessionId: "proxy-ssh",
  },
];
const columnsKey = "tunnelde.panels.forwarding.columns";
const button = (name: string) => screen.getByRole("button", { name });
const item = (name: string) => screen.getByRole("menuitem", { name });
function query(value: string) {
  fireEvent.change(screen.getByRole("combobox", { name: "Search hosts" }), { target: { value } });
}
const names = () =>
  Array.from(document.querySelectorAll(".host-row__name"), (node) => node.textContent);

function fixture() {
  const organize = {
    newHost: vi.fn(),
    importHosts: vi.fn(),
    newGroup: vi.fn(),
    renameGroup: vi.fn(),
    deleteGroup: vi.fn(),
    moveGroup: vi.fn(),
    moveToGroup: vi.fn(),
    toggleFavorite: vi.fn(),
  };
  const index = indexSidebarForwarding(hosts, rules, [], proxies);
  const batch = {
    busy: false,
    failures: [],
    start: vi.fn(),
    stop: vi.fn(),
    runProxies: vi.fn(),
    dismissFailures: vi.fn(),
    statusByHostId: index.statusByHostId,
    proxiesByHost: index.proxiesByHost,
  };
  const open = vi.fn();
  const move = vi.fn();
  function Panel() {
    const controls = useForwardingColumns();
    return (
      <>
        <ForwardingPanelView
          hosts={hosts}
          groups={groups}
          rules={rules}
          sessions={[]}
          hostsLoading={false}
          error={null}
          onOpenHost={open}
          onMoveHost={move}
          organize={organize}
          controls={controls}
          batch={batch}
        />
        <ContextMenuHost />
      </>
    );
  }
  render(<Panel />);
  return { organize, batch, open, move };
}
afterEach(() => {
  cleanup();
  useContextMenu.getState().close();
  habitStorage.removeItem(columnsKey);
});

it("offers host actions, empty groups, nested creation and moving to a full folder path", () => {
  const { organize, open } = fixture();
  expect(names()).toEqual(["Bastion", "Front end", "Analytics", "Test server"]);
  expect(screen.getByText("Laboratory")).toBeTruthy();
  fireEvent.click(button("New host"));
  fireEvent.click(button("Import SSH host"));
  expect(organize.newHost).toHaveBeenCalledOnce();
  expect(organize.importHosts).toHaveBeenCalledOnce();
  fireEvent.click(button("More · Production"));
  fireEvent.click(item("New subgroup"));
  expect(organize.newGroup).toHaveBeenCalledWith("prod", expect.any(Function));
  fireEvent.click(button("More · Analytics"));
  fireEvent.click(item("Add to favorites"));
  expect(organize.toggleFavorite).toHaveBeenCalledWith("two");
  fireEvent.click(button("More · Test server"));
  fireEvent.click(item("Move to group"));
  fireEvent.click(item("Production / Data"));
  expect(organize.moveToGroup).toHaveBeenCalledWith("four", "db");
  expect(open).not.toHaveBeenCalled();
});

it("expands matches temporarily and applies each action only to its visible host set", () => {
  const { batch, open } = fixture();
  fireEvent.click(screen.getByText("Production"));
  expect(names()).toEqual(["Bastion", "Test server"]);
  fireEvent.click(button("Start forwarding for Production"));
  expect(batch.start).toHaveBeenLastCalledWith(["one", "two"]);
  fireEvent.click(button("Start forwarding for Favorites"));
  expect(batch.start).toHaveBeenLastCalledWith(["three"]);
  fireEvent.click(button("Start forwarding for Ungrouped"));
  expect(batch.start).toHaveBeenLastCalledWith(["four"]);
  fireEvent.click(button("Start forwarding for all hosts"));
  expect(batch.start).toHaveBeenLastCalledWith(["one", "two", "three", "four"]);
  query("@group:production @port:5001");
  expect(names()).toEqual(["Analytics"]);
  fireEvent.click(button("Start forwarding for filtered hosts"));
  expect(batch.start).toHaveBeenLastCalledWith(["two"]);
  fireEvent.click(button("Start forwarding for Production"));
  expect(batch.start).toHaveBeenLastCalledWith(["two"]);
  fireEvent.click(button("Start forwarding for Analytics"));
  expect(batch.start).toHaveBeenLastCalledWith(["two"]);
  expect(batch.runProxies).not.toHaveBeenCalled();
  fireEvent.click(button("More · Analytics"));
  fireEvent.click(item("Stop proxy groups · Analytics"));
  expect(batch.runProxies).toHaveBeenCalledWith(["two"], "stop");
  expect(open).not.toHaveBeenCalled();
  query("");
  expect(names()).toEqual(["Bastion", "Test server"]);
});

it("combines host fields, rule names, proxy listeners, favorites and status filters", () => {
  fixture();
  for (const search of [
    "@name:front @host:www @tag:web",
    "@rule:front @user:ops @protocol:ssh",
    "www.example 5000",
    "@is:stopped @port:=5000",
  ]) {
    query(search);
    expect(names()).toEqual(["Front end"]);
  }
  for (const search of ["@is:running", "@port:789", "@rule:mixed", "Production admin", "gateway"]) {
    query(search);
    expect(names()).toEqual(["Analytics"]);
  }
  query("@is:favorite");
  expect(names()).toEqual(["Bastion"]);
  query("no-such-host");
  expect(names()).toEqual([]);
  expect(screen.getByText("No matches")).toBeTruthy();
  expect(button("No forwarding rules are ready to start")).toHaveProperty("disabled", true);
});

it("accepts drags to folders, favorites and root, and blocks manual placement while filtered", () => {
  const { organize, move } = fixture();
  const host = {
    dataTransfer: {
      types: [HOST_MIME],
      getData: (kind: string) => (kind === HOST_MIME ? "one" : ""),
    },
  };
  const group = {
    dataTransfer: {
      types: [GROUP_MIME],
      getData: (kind: string) => (kind === GROUP_MIME ? "prod" : ""),
    },
  };
  const folder = screen.getByText("Laboratory");
  fireEvent.drop(folder, host);
  fireEvent.drop(folder, group);
  expect(organize.moveGroup).toHaveBeenCalledWith("prod", "empty", "after");
  expect(organize.moveToGroup).toHaveBeenCalledWith("one", "empty");
  fireEvent.drop(screen.getByRole("group", { name: "Favorites" }), host);
  expect(organize.moveToGroup).toHaveBeenCalledWith("one", "prod", true);
  fireEvent.drop(screen.getByRole("group", { name: "Ungrouped" }), host);
  expect(organize.moveToGroup).toHaveBeenCalledWith("one", null, false);
  fireEvent.drop(button("Test server"), host);
  expect(move).toHaveBeenCalledOnce();
  query("test");
  fireEvent.drop(button("Test server"), host);
  expect(move).toHaveBeenCalledOnce();
});

it("keeps column preferences separate and reveals an empty group only after successful creation", () => {
  const initial = useSettings.getState().settings.hostList;
  const { organize } = fixture();
  fireEvent.click(button("Columns"));
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Table view" }));
  expect(within(screen.getByRole("treegrid")).getAllByRole("row")).toHaveLength(hosts.length + 1);
  expect(JSON.parse(habitStorage.getItem(columnsKey)!)).toMatchObject({ view: "table" });
  expect(useSettings.getState().settings.hostList).toBe(initial);
  query("Test server");
  organize.newGroup.mockImplementation((_parentId, onCreated) => onCreated());
  fireEvent.click(button("New group"));
  expect(screen.queryByRole("treegrid")).toBeNull();
  expect(screen.getByText("Laboratory")).toBeTruthy();
  expect(names()).toHaveLength(hosts.length);
});
