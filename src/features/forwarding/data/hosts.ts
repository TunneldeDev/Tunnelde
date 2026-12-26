import { create } from "zustand";
import { api } from "@/lib/api/ipc";
import { notifyError } from "@/lib/api/errors";
import type { Host } from "@/lib/api/types";
import type { HostEdit, HostSaved } from "@/lib/api/credentials";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";

interface ForwardingHostsStore {
  hosts: Host[];
  loaded: boolean;
  loading: boolean;
  load: () => Promise<boolean>;
  moveHost: (dragId: string, targetId: string, position?: "before" | "after") => void;
  receiveSavedHost: (host: Host, options?: { renameSession?: boolean }) => void;
  saveHostEditor: (edit: HostEdit) => Promise<HostSaved>;
  deleteHost: (id: string) => Promise<boolean>;
}

let requestVersion = 0;
let editVersion = 0;
const mutations: Array<() => Promise<void>> = [];
let running = false;
const idleWaiters: Array<() => void> = [];

function queueMutation(operation: () => Promise<void>): void {
  mutations.push(operation);
  if (running) return;
  running = true;
  void (async () => {
    let failed = false;
    while (mutations.length) {
      const next = mutations.shift()!;
      try {
        await next();
      } catch (error) {
        failed = true;
        notifyError(error, { domain: "forwardingHosts", operation: "mutation" });
      }
    }
    running = false;
    idleWaiters.splice(0).forEach((resolve) => resolve());
    if (failed) await useForwardingHosts.getState().load();
  })();
}

export const useForwardingHosts = create<ForwardingHostsStore>((set, get) => ({
  hosts: [],
  loaded: false,
  loading: false,
  moveHost: (dragId, targetId, position = "before") => {
    if (dragId === targetId) return;
    const current = get().hosts;
    const dragged = current.find((host) => host.id === dragId);
    const target = current.find((host) => host.id === targetId);
    if (!dragged || !target || dragged.source || target.source) return;
    const rest = current.filter((host) => host.id !== dragId);
    const index = rest.findIndex((host) => host.id === targetId) + (position === "after" ? 1 : 0);
    if (index < 0) return;
    const next = [...rest.slice(0, index), dragged, ...rest.slice(index)].map(
      (host, sortOrder) => ({ ...host, sortOrder }),
    );
    editVersion += 1;
    set({ hosts: next, loading: false });
    queueMutation(() => api.forwardingHostsReorder(next.map((host) => host.id)));
  },
  receiveSavedHost: (host, options) => {
    editVersion += 1;
    set((state) => ({
      hosts: state.hosts.some((item) => item.id === host.id)
        ? state.hosts.map((item) => (item.id === host.id ? host : item))
        : [...state.hosts, host],
      loaded: true,
      loading: false,
    }));
    if (options?.renameSession !== false) {
      useSsh.getState().renameHost(host.id, host.name);
      useWorkspace.getState().renameTab(`forwarding-host:${host.id}`, host.name);
    }
  },
  saveHostEditor: async (edit) => {
    const request = requestVersion;
    const revision = editVersion;
    const result = await api.saveHostEditor({ ...edit, scope: "forwarding" });
    if (request === requestVersion && revision === editVersion) get().receiveSavedHost(result.host);
    else await get().load();
    return result;
  },
  deleteHost: async (id) => {
    const host = get().hosts.find((item) => item.id === id);
    if (!host || host.source) return false;
    try {
      await api.deleteHost(id);
      editVersion += 1;
      set((state) => ({ hosts: state.hosts.filter((item) => item.id !== id), loading: false }));
      return true;
    } catch (error) {
      notifyError(error, { domain: "forwardingHosts", operation: "delete" });
      return false;
    }
  },
  load: async () => {
    if (running) await new Promise<void>((resolve) => idleWaiters.push(resolve));
    const request = ++requestVersion;
    const revision = editVersion;
    set({ loading: true });
    try {
      const hosts = await api.forwardingHostsList();
      if (request !== requestVersion || revision !== editVersion) return false;
      set({ hosts, loaded: true, loading: false });
      return true;
    } catch (error) {
      if (request !== requestVersion || revision !== editVersion) return false;
      set({ loading: false });
      notifyError(error, { domain: "forwardingHosts", operation: "load" });
      return false;
    }
  },
}));
