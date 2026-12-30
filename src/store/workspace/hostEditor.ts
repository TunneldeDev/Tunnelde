import i18n from "@/i18n/i18n";
import type { Host, HostProtocol } from "@/lib/api/types";
import { useDialogs } from "@/store/ui/dialogs";
import { useWorkspace, type WorkspaceTab } from "./index";
import { insert } from "./insert";

export type HostEditState = NonNullable<WorkspaceTab["hostEdit"]>;

export function openHostEditor(
  host: Host | null = null,
  groupId?: string | null,
  section?: HostEditState["section"],
  scope: HostEditState["scope"] = "main",
) {
  return insertHostEditor({ initial: host, groupId, section, scope });
}

export function openHostDraft(protocol: HostProtocol) {
  return insertHostEditor({ initial: null, scope: "main", protocol });
}

function insertHostEditor(
  seed: Pick<HostEditState, "initial" | "groupId" | "section" | "scope" | "protocol">,
) {
  const host = seed.initial;
  const saved = host && !host.source ? host : null;
  const id = saved ? "host:" + saved.id : "host-draft:" + crypto.randomUUID();
  useWorkspace.setState((state) => {
    const previous = state.tabs.find((tab) => tab.id === id);
    const edit = previous?.hostEdit ?? {
      ...seed,
      dirty: false,
      saving: false,
      restorePreview: previous?.preview ?? true,
    };
    const title = saved?.name ?? i18n.t(host ? "hostSources.saveCopy" : "host.newTitle");
    return insert(state, {
      id,
      kind: "host",
      title,
      hostId: saved?.id ?? null,
      pinned: false,
      preview: false,
      hostEdit: edit,
    });
  });
  return id;
}

export function markHostEditor(id: string, dirty: boolean, saving: boolean) {
  useWorkspace.setState((state) => {
    const edit = state.tabs.find((tab) => tab.id === id)?.hostEdit;
    if (!edit || (edit.dirty === dirty && edit.saving === saving)) return state;
    return {
      tabs: state.tabs.map((tab) =>
        tab.id === id ? { ...tab, hostEdit: { ...edit, dirty, saving } } : tab,
      ),
    };
  });
}

export function finishHostEditor(id: string, saved?: Host, connect = false) {
  const state = useWorkspace.getState();
  const tab = state.tabs.find((item) => item.id === id);
  if (!tab?.hostEdit) return;
  const host = saved ?? (tab.hostId ? tab.hostEdit.initial : null);
  if (!host) {
    useWorkspace.getState().close(id);
    return;
  }
  if (tab.hostEdit.scope === "forwarding") {
    const nextId = "forwarding-host:" + host.id;
    if (state.tabs.some((item) => item.id === nextId && item.id !== id)) {
      markHostEditor(id, false, false);
      state.close(id);
      useWorkspace.getState().renameTab(nextId, host.name);
      if (state.activeId === id) useWorkspace.getState().activate(nextId);
      return;
    }
    useWorkspace.setState((current) => ({
      tabs: current.tabs.map((item) =>
        item === tab
          ? {
              id: nextId,
              kind: "forwardingHost",
              title: host.name,
              hostId: null,
              forwardingHostId: host.id,
              pinned: item.pinned,
              preview: false,
            }
          : item,
      ),
      panes: current.panes.map((p) =>
        p.tabIds.includes(id)
          ? {
              ...p,
              tabIds: p.tabIds.map((item) => (item === id ? nextId : item)),
              activeId: p.activeId === id ? nextId : p.activeId,
            }
          : p,
      ),
      activeId: current.activeId === id ? nextId : current.activeId,
    }));
    return;
  }
  const nextId = "host:" + host.id;
  const existing = state.tabs.find((item) => item.id === nextId && item.id !== id);
  if (existing) {
    markHostEditor(id, false, false);
    state.close(id);
    state.activate(nextId);
    return;
  }
  const owner = state.panes.find((p) => p.tabIds.includes(id));
  const preview =
    !tab.pinned &&
    (connect || tab.hostEdit.restorePreview) &&
    !state.tabs.some((t) => t.preview && owner?.tabIds.includes(t.id));
  const details: WorkspaceTab = {
    id: nextId,
    kind: "host",
    hostId: host.id,
    title: host.name,
    pinned: tab.pinned,
    preview,
  };
  useWorkspace.setState({
    tabs: state.tabs.map((item) => (item === tab ? details : item)),
    panes: state.panes.map((p) =>
      p === owner
        ? {
            ...p,
            tabIds: p.tabIds.map((k) => (k === id ? nextId : k)),
            activeId: p.activeId === id ? nextId : p.activeId,
          }
        : p,
    ),
    activeId: state.activeId === id ? nextId : state.activeId,
  });
}

export function cancelHostEditor(id: string, committed?: Host) {
  const tab = useWorkspace.getState().tabs.find((t) => t.id === id);
  if (!tab?.hostEdit || tab.hostEdit.saving) return;
  const finish = () => finishHostEditor(id, committed);
  if (!tab.hostEdit.dirty) return finish();
  useDialogs.getState().confirm({
    title: i18n.t("editor.discardTitle"),
    body: i18n.t("editor.discardBody", { name: tab.title }),
    confirmLabel: i18n.t("editor.discard"),
    danger: true,
    focusCancel: true,
    onConfirm: finish,
  });
}

export function unsavedHosts() {
  const tabs = useWorkspace.getState().tabs.filter((t) => t.hostEdit?.dirty || t.hostEdit?.saving);
  return tabs.length ? i18n.t("host.unsaved", { names: tabs.map((t) => t.title).join(", ") }) : "";
}
