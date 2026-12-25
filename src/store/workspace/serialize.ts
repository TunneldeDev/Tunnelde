import type { TabRecord } from "@/lib/api/types";
import { WORKSPACE_LAYOUT_RECORD_ID, type WorkspaceStore, type WorkspaceTab } from "./model";

export function serializeWorkspace({
  tabs,
  panes,
  layout,
  activePaneId,
}: Pick<WorkspaceStore, "tabs" | "panes" | "layout" | "activePaneId">): TabRecord[] {
  const temporary = new Set(
    tabs
      .filter((tab) => (tab.kind === "host" && !tab.hostId) || tab.kind === "forwardingHost")
      .map((tab) => tab.id),
  );
  if (temporary.size) {
    tabs = tabs.filter((tab) => !temporary.has(tab.id));
    panes = panes.map((p) => ({
      ...p,
      tabIds: p.tabIds.filter((id) => !temporary.has(id)),
      activeId: p.activeId && temporary.has(p.activeId) ? null : p.activeId,
    }));
  }
  const ordered = panes
    .flatMap((item) => item.tabIds)
    .map((id) => tabs.find((tab) => tab.id === id))
    .filter((tab): tab is WorkspaceTab => !!tab);
  const snapshot = JSON.stringify({
    version: 1,
    panes: panes.map(({ id, tabIds, activeId, locked }) => ({
      id,
      tabIds,
      activeId,
      ...(locked ? { locked } : {}),
    })),
    layout,
    activePaneId,
    hiddenTabIds: tabs.filter((tab) => tab.kind === "sidebar" && tab.hidden).map((tab) => tab.id),
    previewTabIds: tabs.filter((tab) => tab.preview).map((tab) => tab.id),
    vncDesktops: Object.fromEntries(
      tabs.flatMap((tab) =>
        tab.kind === "vnc" && tab.vnc ? [[tab.id, { host: tab.vnc.host, port: tab.vnc.port }]] : [],
      ),
    ),
    localFilePanes: Object.fromEntries(
      tabs.flatMap((tab) =>
        tab.filePane?.source.kind === "local" && tab.filePane.path
          ? [[tab.id, tab.filePane.path]]
          : [],
      ),
    ),
    remoteFilePanes: Object.fromEntries(
      tabs.flatMap((tab) =>
        tab.filePane?.source.kind === "remote" && tab.filePane.path && tab.filePane.remoteIdentity
          ? [[tab.id, { ...tab.filePane.remoteIdentity, path: tab.filePane.path }]]
          : [],
      ),
    ),
    remoteDesktopTargets: Object.fromEntries(
      tabs.flatMap((tab) =>
        tab.kind === "rdp" && tab.rdp
          ? [[tab.id, { host: tab.rdp.host, port: tab.rdp.port, username: tab.rdp.username }]]
          : [],
      ),
    ),
  });
  if (ordered.length === 0 && panes.some((pane) => pane.locked))
    return [
      {
        id: WORKSPACE_LAYOUT_RECORD_ID,
        kind: "welcome",
        title: "Tunnelde",
        hostId: null,
        sortOrder: 0,
        pinned: false,
        state: snapshot,
      },
    ];
  return ordered.map((tab, index) => ({
    id: tab.id,
    kind: tab.kind,
    title: tab.title,
    hostId: tab.hostId,
    sortOrder: index,
    pinned: tab.pinned,
    state: index === 0 ? snapshot : null,
  }));
}
