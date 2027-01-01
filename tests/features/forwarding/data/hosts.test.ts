import { beforeEach, expect, it, vi } from "vitest";
import type { Group, Host, HostsSnapshot } from "@/lib/api/types";
import type { HostSaved } from "@/lib/api/credentials";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";

const { api, notifyError, workspace } = vi.hoisted(() => ({
  workspace: {
    tabs: [] as Array<{ hostEdit: { scope: string; initial: Host } }>,
    renameTab: vi.fn(),
  },
  notifyError: vi.fn(),
  api: {
    forwardingHostsSnapshot: vi.fn(),
    forwardingHostGroupCreate: vi.fn(),
    forwardingHostGroupUpdate: vi.fn(),
    forwardingHostGroupDelete: vi.fn(),
    forwardingHostGroupsReorder: vi.fn(),
    forwardingHostMove: vi.fn(),
    forwardingHostsReorder: vi.fn(),
    forwardingHostFavorite: vi.fn(),
    saveHostEditor: vi.fn(),
  },
}));
vi.mock("@/lib/api/ipc", () => ({ api }));
vi.mock("@/lib/api/errors", () => ({ notifyError }));
vi.mock("@/store/session/ssh", () => ({ useSsh: { getState: () => ({ renameHost: vi.fn() }) } }));
vi.mock("@/store/workspace", () => ({
  useWorkspace: { getState: () => workspace },
}));

function group(id: string, parentId: string | null, sortOrder: number): Group {
  return { id, parentId, name: id, sortOrder, createdAt: 0, updatedAt: 0 };
}
function host(id: string, groupId: string | null, sortOrder: number): Host {
  return {
    id,
    groupId,
    name: id,
    sortOrder,
    host: id + ".test",
    port: 22,
    username: "user",
    authMethod: "agent",
    favorite: false,
    tags: [],
    color: null,
    note: null,
    keyPath: null,
    lastUsedAt: null,
    createdAt: 0,
    updatedAt: 0,
  };
}

const state = useForwardingHosts.getState;
const root = group("root", null, 0);
const child = group("child", root.id, 1);
const empty = group("empty", null, 2);
const first = host("one", child.id, 0);
const second = host("two", null, 1);
const snapshot = { hosts: [first, second], groups: [root, child, empty] };

beforeEach(() => {
  vi.resetAllMocks();
  workspace.tabs = [];
  api.forwardingHostsSnapshot.mockResolvedValue(snapshot);
  useForwardingHosts.setState({ ...snapshot, loaded: true, loading: false });
});

it("loads empty folders and creates and renames a nested folder without losing its parent", async () => {
  useForwardingHosts.setState({ groups: [], hosts: [], loaded: false });
  expect(await state().load()).toBe(true);
  expect(state().groups).toEqual(snapshot.groups);
  const created = group("new", child.id, 3);
  api.forwardingHostGroupCreate.mockResolvedValue(created);
  expect(await state().createGroup("new", child.id)).toEqual(created);
  expect(api.forwardingHostGroupCreate).toHaveBeenCalledWith({ name: "new", parentId: child.id });
  api.forwardingHostGroupUpdate.mockResolvedValue({ ...created, name: "renamed" });
  expect(await state().renameGroup(created.id, "renamed")).toBe(true);
  expect(api.forwardingHostGroupUpdate).toHaveBeenCalledWith(created.id, {
    name: "renamed",
    parentId: child.id,
  });
  expect(state().groups.at(-1)).toMatchObject({ name: "renamed", parentId: child.id });
});

it("only reorders siblings and rejects missing and foreign targets before IPC", async () => {
  state().moveGroup(root.id, child.id);
  state().moveGroup(child.id, "main");
  state().moveToGroup(first.id, "main");
  state().moveHost("main", second.id);
  expect(await state().createGroup("foreign", "main")).toBeNull();
  expect(await state().renameGroup("main", "foreign")).toBe(false);
  expect(await state().deleteGroup("main")).toBe(false);
  expect(state().groups).toEqual(snapshot.groups);
  expect(state().hosts).toEqual(snapshot.hosts);
  state().moveGroup(root.id, empty.id, "after");
  expect(state().groups.map((g) => [g.id, g.sortOrder])).toEqual([
    [child.id, 0],
    [empty.id, 1],
    [root.id, 2],
  ]);
  await state().load();
  expect(api.forwardingHostGroupsReorder).toHaveBeenCalledExactlyOnceWith([
    child.id,
    empty.id,
    root.id,
  ]);
  expect(api.forwardingHostMove).not.toHaveBeenCalled();
  expect(api.forwardingHostGroupCreate).not.toHaveBeenCalled();
  expect(api.forwardingHostGroupUpdate).not.toHaveBeenCalled();
  expect(api.forwardingHostGroupDelete).not.toHaveBeenCalled();
});

it("preserves folders when dropping onto a favorite, and allows moving into an empty group", async () => {
  useForwardingHosts.setState({ hosts: [{ ...first, favorite: true }, second] });
  state().moveHost(second.id, first.id);
  expect(state().hosts[0]).toMatchObject({ id: second.id, groupId: null, favorite: true });
  state().moveToGroup(second.id, empty.id);
  expect(state().hosts[1]).toMatchObject({ id: second.id, groupId: empty.id, favorite: false });
  state().moveToGroup(second.id, null);
  expect(state().hosts[1]?.groupId).toBeNull();
  await state().load();
  expect(api.forwardingHostMove.mock.calls).toEqual([
    [second.id, null, true, [second.id, first.id]],
    [second.id, empty.id, false, [first.id, second.id]],
    [second.id, null, false, [first.id, second.id]],
  ]);
  expect(api.forwardingHostsReorder).not.toHaveBeenCalled();
  expect(api.saveHostEditor).not.toHaveBeenCalled();
});

it("reorders a flat projection without changing the hidden favorite or group", async () => {
  useForwardingHosts.setState({ hosts: [{ ...first, favorite: true }, second] });
  state().moveHost(first.id, second.id, "after", "flat");
  expect(state().hosts[1]).toMatchObject({ id: first.id, groupId: child.id, favorite: true });
  await state().load();
  expect(api.forwardingHostsReorder).toHaveBeenCalledExactlyOnceWith([second.id, first.id]);
  expect(api.forwardingHostMove).not.toHaveBeenCalled();
});

it("serializes rapid favorites from stale rows and ignores older snapshots", async () => {
  let finish!: (value: HostsSnapshot) => void;
  api.forwardingHostsSnapshot.mockReturnValueOnce(
    new Promise<HostsSnapshot>((resolve) => (finish = resolve)),
  );
  const loading = state().load();
  let complete!: () => void;
  api.forwardingHostFavorite.mockReturnValueOnce(
    new Promise<void>((resolve) => (complete = resolve)),
  );
  const starred = state().toggleFavorite(first);
  expect(state().hosts[0]?.favorite).toBe(true);
  const unstarred = state().toggleFavorite(first);
  await Promise.resolve();
  expect(api.forwardingHostFavorite).toHaveBeenCalledTimes(1);
  complete();
  await Promise.all([starred, unstarred]);
  finish({ hosts: [], groups: [] });
  expect(await loading).toBe(false);
  expect(state().hosts).toEqual(snapshot.hosts);
  expect(state().groups).toEqual(snapshot.groups);
  expect(api.forwardingHostFavorite.mock.calls).toEqual([
    [first.id, true],
    [first.id, false],
  ]);
});

it("recovers both collections after a rejected move without dropping a subsequent write", async () => {
  api.forwardingHostMove.mockRejectedValueOnce(new Error("stale"));
  const saved = { ...second, favorite: true };
  api.forwardingHostsSnapshot.mockResolvedValue({ groups: [root, child], hosts: [first, saved] });
  state().moveToGroup(first.id, empty.id);
  await state().toggleFavorite(second);
  await vi.waitFor(() => expect(state().groups).toEqual([root, child]));
  expect(state().hosts).toEqual([first, saved]);
  expect(api.forwardingHostFavorite).toHaveBeenCalledWith(second.id, true);
  expect(notifyError).toHaveBeenCalledTimes(1);
});

it("reloads detached hosts when a folder and its descendants are deleted", async () => {
  const detached = { ...first, groupId: null, favorite: true };
  api.forwardingHostsSnapshot.mockResolvedValue({ groups: [empty], hosts: [detached, second] });
  expect(await state().deleteGroup(root.id)).toBe(true);
  expect(api.forwardingHostGroupDelete).toHaveBeenCalledWith(root.id);
  expect(state().groups).toEqual([empty]);
  expect(state().hosts).toEqual([detached, second]);
});

it("keeps committed deletions visible if a newer favorite supersedes the refresh", async () => {
  let finish!: (value: HostsSnapshot) => void;
  api.forwardingHostsSnapshot.mockReturnValueOnce(
    new Promise<HostsSnapshot>((resolve) => (finish = resolve)),
  );
  const deleting = state().deleteGroup(root.id);
  await vi.waitFor(() => expect(api.forwardingHostsSnapshot).toHaveBeenCalled());
  await state().toggleFavorite(first);
  finish({ groups: [empty], hosts: [{ ...first, groupId: null }, second] });
  expect(await deleting).toBe(true);
  expect(state().groups).toEqual([empty]);
  expect(state().hosts).toEqual([{ ...first, favorite: true, groupId: null }, second]);
});

it("preserves newer sidebar changes on a rename and respects explicit editor changes", async () => {
  workspace.tabs = [{ hostEdit: { scope: "forwarding", initial: first } }];
  const edit = {
    id: first.id,
    input: { ...first, name: "Renamed" },
    route: { proxy: "", jumpHosts: [] },
    credential: { action: "keep" as const },
  };
  const moved = { ...edit.input, groupId: empty.id, favorite: true };
  state().moveToGroup(first.id, empty.id, true);
  api.saveHostEditor.mockResolvedValueOnce({ host: moved, credentialError: null });
  await state().saveHostEditor(edit);
  expect(api.saveHostEditor).toHaveBeenCalledWith({ ...edit, scope: "forwarding", input: moved });
  workspace.tabs = [{ hostEdit: { scope: "forwarding", initial: moved } }];
  const cleared = { ...edit.input, groupId: null, favorite: false };
  api.saveHostEditor.mockResolvedValueOnce({ host: cleared, credentialError: null });
  await state().saveHostEditor({ ...edit, input: cleared });
  expect(api.saveHostEditor).toHaveBeenLastCalledWith({
    ...edit,
    scope: "forwarding",
    input: cleared,
  });
  expect(state().hosts.find((host) => host.id === first.id)).toEqual(cleared);
});

it("loads existing folders when an import arrives before the initial snapshot", async () => {
  useForwardingHosts.setState({ hosts: [], groups: [], loaded: false });
  const imported = host("imported", null, 2);
  let finish!: (value: HostsSnapshot) => void;
  api.forwardingHostsSnapshot
    .mockReturnValueOnce(new Promise<HostsSnapshot>((resolve) => (finish = resolve)))
    .mockResolvedValue({ ...snapshot, hosts: [first, second, imported] });
  const initial = state().load();
  state().receiveSavedHost(imported, { renameSession: false });
  finish(snapshot);
  expect(await initial).toBe(false);
  await vi.waitFor(() => expect(state().groups).toEqual(snapshot.groups));
  expect(state().hosts).toEqual([first, second, imported]);
});

it("uses forwarding editor scope and does not restore fields from a late save after a favorite", async () => {
  let finish!: (value: HostSaved) => void;
  api.saveHostEditor.mockReturnValueOnce(new Promise<HostSaved>((resolve) => (finish = resolve)));
  const saving = state().saveHostEditor({
    id: first.id,
    input: first,
    route: { proxy: "", jumpHosts: [] },
    credential: { action: "keep" },
  });
  expect(api.saveHostEditor).toHaveBeenCalledWith(expect.objectContaining({ scope: "forwarding" }));
  const current = { ...first, favorite: true };
  api.forwardingHostsSnapshot.mockResolvedValue({ ...snapshot, hosts: [current, second] });
  await state().toggleFavorite(first);
  finish({ host: first, credentialError: null });
  await saving;
  expect(state().hosts[0]).toEqual(current);
});
