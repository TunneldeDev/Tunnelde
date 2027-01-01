import { create } from "zustand";
import { api } from "@/lib/api/ipc";
import { notifyError } from "@/lib/api/errors";
import type { Group, Host, HostsSnapshot } from "@/lib/api/types";
import type { HostEdit, HostSaved } from "@/lib/api/credentials";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";

interface ForwardingHostsStore {
  hosts: Host[];
  groups: Group[];
  loaded: boolean;
  loading: boolean;
  load: () => Promise<boolean>;
  moveHost: (
    dragId: string,
    targetId: string,
    position?: "before" | "after",
    mode?: "tree" | "flat",
  ) => void;
  moveGroup: (dragId: string, targetId: string, position?: "before" | "after") => void;
  moveToGroup: (id: string, groupId: string | null, favorite?: boolean) => void;
  toggleFavorite: (host: Host) => Promise<void>;
  createGroup: (name: string, parentId?: string | null) => Promise<Group | null>;
  renameGroup: (id: string, name: string) => Promise<boolean>;
  deleteGroup: (id: string) => Promise<boolean>;
  receiveSavedHost: (host: Host, options?: { renameSession?: boolean }) => void;
  saveHostEditor: (edit: HostEdit) => Promise<HostSaved>;
  deleteHost: (id: string) => Promise<boolean>;
}

let requestVersion = 0;
let editVersion = 0;
let pending: Promise<void> | undefined;

// Serialize sidebar writes. The caller sees its own result, and a rejected
// operation never prevents the next write or a recovery snapshot.
function queueMutation<T>(operation: () => Promise<T>): Promise<T> {
  const result = (pending ?? Promise.resolve()).then(operation);
  const clear = () => {
    if (pending === done) pending = undefined;
  };
  const done = result.then(clear, clear);
  pending = done;
  return result;
}

async function persistOptimistic(operation: () => Promise<void>) {
  try {
    await queueMutation(operation);
  } catch (error) {
    notifyError(error, { domain: "forwardingHosts", operation: "mutation" });
    await useForwardingHosts.getState().load();
  }
}

function place<T extends Group | Host>(
  current: T[],
  dragged: T,
  targetId?: string,
  position: "before" | "after" = "before",
) {
  const rest = current.filter((item) => item.id !== dragged.id);
  const index =
    targetId === undefined
      ? rest.length
      : rest.findIndex((item) => item.id === targetId) + (position === "after" ? 1 : 0);
  rest.splice(index, 0, dragged);
  return rest.map((item, sortOrder) => ({ ...item, sortOrder }));
}

function persistMove(host: Host, next: Host[]) {
  const ids = next.filter((item) => !item.source).map((item) => item.id);
  void persistOptimistic(() => api.forwardingHostMove(host.id, host.groupId, host.favorite, ids));
}

// The editor keeps its opening values until save. A sidebar move or favorite
// can commit in the meantime. Only override a newer value on an explicit edit.
function editorInput({ id, input }: HostEdit, hosts: Host[]) {
  const current = id && hosts.find((host) => host.id === id);
  if (!current) return input;
  const initial = useWorkspace
    .getState()
    .tabs.find((tab) => tab.hostEdit?.scope === "forwarding" && tab.hostEdit.initial?.id === id)
    ?.hostEdit?.initial;
  return {
    ...input,
    groupId:
      input.groupId === undefined || input.groupId === initial?.groupId
        ? current.groupId
        : input.groupId,
    favorite:
      input.favorite === undefined || input.favorite === initial?.favorite
        ? current.favorite
        : input.favorite,
  };
}

// Mirror ON DELETE CASCADE / SET NULL once the write commits. A refresh may
// fail or be superseded by a newer edit before its snapshot arrives.
function detachGroup({ groups, hosts }: HostsSnapshot, id: string): HostsSnapshot {
  const children = new Map<string, string[]>();
  for (const group of groups) {
    if (!group.parentId) continue;
    const siblings = children.get(group.parentId) ?? [];
    siblings.push(group.id);
    children.set(group.parentId, siblings);
  }
  const removed = new Set([id]);
  for (const parent of removed) {
    for (const child of children.get(parent) ?? []) removed.add(child);
  }
  return {
    groups: groups.filter((group) => !removed.has(group.id)),
    hosts: hosts.map((host) =>
      host.groupId && removed.has(host.groupId) ? { ...host, groupId: null } : host,
    ),
  };
}

export const useForwardingHosts = create<ForwardingHostsStore>((set, get) => ({
  hosts: [],
  groups: [],
  loaded: false,
  loading: false,
  moveHost: (dragId, targetId, position = "before", mode = "tree") => {
    if (dragId === targetId) return;
    const current = get().hosts;
    const dragged = current.find((host) => host.id === dragId);
    const target = current.find((host) => host.id === targetId);
    if (!dragged || !target || dragged.source || target.source) return;
    // A satellite shows a flat projection without folder or favorite metadata.
    // Its reorder operation must never implicitly change either field.
    const placed =
      mode === "flat"
        ? dragged
        : {
            ...dragged,
            groupId: target.favorite ? dragged.groupId : target.groupId,
            favorite: target.favorite,
          };
    const next = place(current, placed, targetId, position);
    editVersion += 1;
    set({ hosts: next, loading: false });
    if (dragged.groupId !== placed.groupId || dragged.favorite !== placed.favorite) {
      persistMove(placed, next);
    } else {
      const ids = next.filter((host) => !host.source).map((host) => host.id);
      void persistOptimistic(() => api.forwardingHostsReorder(ids));
    }
  },
  moveGroup: (dragId, targetId, position = "before") => {
    if (dragId === targetId) return;
    const current = get().groups;
    const dragged = current.find((group) => group.id === dragId);
    const target = current.find((group) => group.id === targetId);
    if (!dragged || !target || dragged.parentId !== target.parentId) return;
    const groups = place(current, dragged, targetId, position);
    editVersion += 1;
    set({ groups, loading: false });
    void persistOptimistic(() => api.forwardingHostGroupsReorder(groups.map((group) => group.id)));
  },
  moveToGroup: (id, groupId, favorite = false) => {
    if (groupId !== null && !get().groups.some((group) => group.id === groupId)) return;
    const current = get().hosts;
    const host = current.find((item) => item.id === id);
    if (!host || host.source || (host.groupId === groupId && host.favorite === favorite)) return;
    const placed = { ...host, groupId, favorite };
    const next = place(current, placed);
    editVersion += 1;
    set({ hosts: next, loading: false });
    persistMove(placed, next);
  },
  toggleFavorite: async (host) => {
    const latest = get().hosts.find((item) => item.id === host.id);
    if (!latest || latest.source || host.source) return;
    const favorite = !latest.favorite;
    editVersion += 1;
    set((state) => ({
      hosts: state.hosts.map((item) => (item.id === host.id ? { ...item, favorite } : item)),
      loading: false,
    }));
    await persistOptimistic(() => api.forwardingHostFavorite(host.id, favorite));
  },
  createGroup: async (name, parentId = null) => {
    if (parentId !== null && !get().groups.some((group) => group.id === parentId)) return null;
    try {
      const group = await queueMutation(() => api.forwardingHostGroupCreate({ name, parentId }));
      editVersion += 1;
      set((state) => ({
        groups: state.groups.some((item) => item.id === group.id)
          ? state.groups
          : [...state.groups, group],
        loading: false,
      }));
      return group;
    } catch (error) {
      notifyError(error, { domain: "forwardingHosts", operation: "groupCreate" });
      return null;
    }
  },
  renameGroup: async (id, name) => {
    const current = get().groups.find((group) => group.id === id);
    if (!current) return false;
    try {
      const saved = await queueMutation(() =>
        api.forwardingHostGroupUpdate(id, { name, parentId: current.parentId }),
      );
      editVersion += 1;
      set((state) => ({
        groups: state.groups.map((group) =>
          group.id === id ? { ...group, name: saved.name, updatedAt: saved.updatedAt } : group,
        ),
        loading: false,
      }));
      return true;
    } catch (error) {
      notifyError(error, { domain: "forwardingHosts", operation: "groupUpdate" });
      return false;
    }
  },
  deleteGroup: async (id) => {
    if (!get().groups.some((group) => group.id === id)) return false;
    try {
      await queueMutation(() => api.forwardingHostGroupDelete(id));
      editVersion += 1;
      set((state) => ({ ...detachGroup(state, id), loading: false }));
      await get().load();
      return true;
    } catch (error) {
      notifyError(error, { domain: "forwardingHosts", operation: "groupDelete" });
      return false;
    }
  },
  receiveSavedHost: (host, options) => {
    const refresh = !get().loaded || get().loading;
    editVersion += 1;
    set((state) => ({
      hosts: state.hosts.some((item) => item.id === host.id)
        ? state.hosts.map((item) => (item.id === host.id ? host : item))
        : [...state.hosts, host],
      loaded: true,
      loading: false,
    }));
    // A single import can arrive before the first full snapshot, including
    // when opened from the main Hosts panel. Do not lose empty folders.
    if (refresh) void get().load();
    if (options?.renameSession !== false) {
      useSsh.getState().renameHost(host.id, host.name);
      useWorkspace.getState().renameTab(`forwarding-host:${host.id}`, host.name);
    }
  },
  saveHostEditor: async (edit) => {
    while (pending) await pending;
    const request = requestVersion;
    const revision = editVersion;
    const result = await api.saveHostEditor({
      ...edit,
      input: editorInput(edit, get().hosts),
      scope: "forwarding",
    });
    if (request === requestVersion && revision === editVersion) get().receiveSavedHost(result.host);
    else await get().load();
    return result;
  },
  deleteHost: async (id) => {
    const host = get().hosts.find((item) => item.id === id);
    if (!host || host.source) return false;
    try {
      await queueMutation(() => api.forwardingHostDelete(id));
      editVersion += 1;
      set((state) => ({ hosts: state.hosts.filter((item) => item.id !== id), loading: false }));
      return true;
    } catch (error) {
      notifyError(error, { domain: "forwardingHosts", operation: "delete" });
      return false;
    }
  },
  load: async () => {
    while (pending) await pending;
    const request = ++requestVersion;
    const revision = editVersion;
    set({ loading: true });
    try {
      const { hosts, groups } = await api.forwardingHostsSnapshot();
      if (request !== requestVersion || revision !== editVersion) return false;
      set({ hosts, groups, loaded: true, loading: false });
      return true;
    } catch (error) {
      if (request !== requestVersion || revision !== editVersion) return false;
      set({ loading: false });
      notifyError(error, { domain: "forwardingHosts", operation: "load" });
      return false;
    }
  },
}));
