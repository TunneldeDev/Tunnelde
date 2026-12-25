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
  receiveSavedHost: (host: Host, options?: { renameSession?: boolean }) => void;
  saveHostEditor: (edit: HostEdit) => Promise<HostSaved>;
  deleteHost: (id: string) => Promise<boolean>;
}

let requestVersion = 0;
let editVersion = 0;

export const useForwardingHosts = create<ForwardingHostsStore>((set, get) => ({
  hosts: [],
  loaded: false,
  loading: false,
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
