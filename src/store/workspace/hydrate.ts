import { createSettingsEditorEntry, SETTINGS_EDITOR_ID } from "@/store/editors/settingsDocument";
import { useEditors } from "@/store/editors";
import type { TabRecord } from "@/lib/api/types";
import { useNavigation } from "@/store/workspace/navigation";
import { sidebarViewOf } from "@/lib/session/workspace/sidebarDock";
import {
  FIRST_PANE,
  SUPPORTED_KINDS,
  WORKSPACE_LAYOUT_RECORD_ID,
  type PanesState,
  type WorkspacePane,
  type WorkspaceStore,
  type WorkspaceTab,
} from "./model";
import { layoutPanes, readLayout, settle } from "./layout";
import { restoredVncTarget } from "./vnc";

type SetWorkspace = (
  partial:
    Partial<WorkspaceStore> | ((state: WorkspaceStore) => Partial<WorkspaceStore> | WorkspaceStore),
) => void;

export function hydrateWorkspace(records: TabRecord[], set: SetWorkspace): void {
  const updateIds = new Set(
    records.filter((record) => record.kind === "updates").map((record) => record.id),
  );
  // Restore the saved host without initiating a connection or loading credentials.
  const existingDetails = new Set(
    records.filter((r) => r.kind === "host" && r.hostId).map((r) => r.id),
  );
  const savedDesktops = new Map<string, string>();
  const normalizeId = (id: string) =>
    updateIds.has(id) ? "page:settings" : (savedDesktops.get(id) ?? id);
  if (updateIds.size && !records.some((record) => record.kind === "settings")) {
    useNavigation.getState().selectSettings("updates");
  }
  records = records.map((record) =>
    record.kind === "updates"
      ? {
          ...record,
          id: "page:settings",
          kind: "settings",
          title: "settings",
        }
      : record,
  );
  let localFilePanes: Record<string, unknown> = {};
  let remoteFilePanes: Record<string, unknown> = {};
  let remoteDesktopTargets: Record<string, unknown> = {};
  let vncDesktops: Record<string, unknown> = {};
  try {
    const metadata = records.find((record) => record.state)?.state;
    const parsed: unknown = metadata ? JSON.parse(metadata) : null;
    if (
      parsed &&
      typeof parsed === "object" &&
      "localFilePanes" in parsed &&
      parsed.localFilePanes &&
      typeof parsed.localFilePanes === "object" &&
      !Array.isArray(parsed.localFilePanes)
    ) {
      localFilePanes = parsed.localFilePanes as Record<string, unknown>;
    }
    if (
      parsed &&
      typeof parsed === "object" &&
      "remoteFilePanes" in parsed &&
      parsed.remoteFilePanes &&
      typeof parsed.remoteFilePanes === "object" &&
      !Array.isArray(parsed.remoteFilePanes)
    )
      remoteFilePanes = parsed.remoteFilePanes as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed === "object" &&
      "remoteDesktopTargets" in parsed &&
      parsed.remoteDesktopTargets &&
      typeof parsed.remoteDesktopTargets === "object" &&
      !Array.isArray(parsed.remoteDesktopTargets)
    )
      remoteDesktopTargets = parsed.remoteDesktopTargets as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed === "object" &&
      "vncDesktops" in parsed &&
      parsed.vncDesktops &&
      typeof parsed.vncDesktops === "object" &&
      !Array.isArray(parsed.vncDesktops)
    )
      vncDesktops = parsed.vncDesktops as Record<string, unknown>;
  } catch {
    /* Older or malformed snapshots do not restore file panels. */
  }
  const tabs: WorkspaceTab[] = [];
  for (const record of records) {
    if (record.id === WORKSPACE_LAYOUT_RECORD_ID && record.kind === "welcome") continue;
    const vnc = record.kind === "vnc" ? restoredVncTarget(record.id, vncDesktops[record.id]) : null;
    if (record.kind === "vnc" && !vnc) continue;
    const filePath = localFilePanes[record.id];
    const remote = remoteFilePanes[record.id];
    const candidate =
      remote && typeof remote === "object" ? (remote as Record<string, unknown>) : {};
    const remoteFilePane =
      record.kind === "sftp" &&
      (record.id.startsWith("files:") || record.id.startsWith("sftp:")) &&
      typeof candidate.hostId === "string" &&
      candidate.hostId.length > 0 &&
      candidate.hostId.length <= 512 &&
      typeof candidate.address === "string" &&
      candidate.address.length > 0 &&
      candidate.address.length <= 4096 &&
      typeof candidate.path === "string" &&
      candidate.path.startsWith("/") &&
      candidate.path.length <= 32768 &&
      !candidate.path.includes("\0");
    const localFilePane =
      record.kind === "sftp" &&
      (record.id.startsWith("files:") || record.id.startsWith("sftp:")) &&
      typeof filePath === "string" &&
      filePath.length > 0 &&
      filePath.length <= 32768 &&
      !filePath.includes("\0") &&
      (/^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith("/") || filePath.startsWith("\\\\"));
    const settingsEditor = record.kind === "editor" && record.id === SETTINGS_EDITOR_ID;
    const desktopTarget = remoteDesktopTargets[record.id];
    const desktop =
      desktopTarget && typeof desktopTarget === "object"
        ? (desktopTarget as Record<string, unknown>)
        : null;
    const remoteDesktop =
      record.kind === "rdp" &&
      /^rdp:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(record.id) &&
      desktop &&
      typeof desktop.host === "string" &&
      desktop.host.length > 0 &&
      desktop.host.length <= 253 &&
      !desktop.host.includes("\0") &&
      Number.isInteger(desktop.port) &&
      Number(desktop.port) >= 1 &&
      Number(desktop.port) <= 65535 &&
      (desktop.username === undefined ||
        (typeof desktop.username === "string" && desktop.username.length <= 512));
    if (
      (!SUPPORTED_KINDS.includes(record.kind) || (record.kind === "rdp" && !remoteDesktop)) &&
      !localFilePane &&
      !remoteFilePane &&
      !settingsEditor &&
      !remoteDesktop
    ) {
      continue;
    }
    if (record.kind === "host" && !record.hostId) {
      continue;
    }
    if (record.kind === "forwardingHost") continue;
    if (remoteDesktop && record.hostId) {
      const id = `host:${record.hostId}`;
      // Keep an existing details tab in its own pane, even when the desktop came first.
      if (existingDetails.has(id)) continue;
      savedDesktops.set(record.id, id);
      if (!tabs.some((item) => item.id === id))
        tabs.push({
          id,
          kind: "host",
          hostId: record.hostId,
          title: record.title,
          pinned: record.pinned,
        });
      continue;
    }
    if (record.kind === "sidebar" && !sidebarViewOf(record.id)) continue;
    if (tabs.some((tab) => tab.id === record.id)) continue;
    if (settingsEditor && !useEditors.getState().entries[SETTINGS_EDITOR_ID])
      useEditors.setState((state) => ({
        entries: { ...state.entries, [SETTINGS_EDITOR_ID]: createSettingsEditorEntry() },
      }));
    tabs.push({
      id: record.id,
      kind: record.kind,
      title: record.title,
      hostId: record.hostId,
      pinned: record.pinned,
      ...(vnc ? { vnc } : {}),
      ...(localFilePane
        ? {
            filePane: {
              source: { kind: "local" as const },
              path: filePath,
              ownerSessionId: "restored",
            },
          }
        : {}),
      ...(remoteFilePane && !localFilePane
        ? {
            filePane: {
              source: { kind: "remote" as const, sessionId: "" },
              path: candidate.path as string,
              ownerSessionId: "",
              offline: true,
              remoteIdentity: {
                hostId: candidate.hostId as string,
                address: candidate.address as string,
              },
            },
          }
        : {}),
      ...(remoteDesktop && desktop
        ? {
            rdp: {
              host: desktop.host as string,
              port: Number(desktop.port),
              username: desktop.username as string,
            },
          }
        : {}),
    });
  }
  let restored: PanesState | undefined;
  try {
    const metadata = records.find((record) => record.state)?.state;
    const snapshot = metadata
      ? (JSON.parse(metadata) as {
          version?: unknown;
          layout?: unknown;
          panes?: WorkspacePane[];
          activePaneId?: string;
          hiddenTabIds?: unknown;
          previewTabIds?: unknown;
        })
      : null;
    const layout = readLayout(snapshot?.layout);
    if (snapshot?.version === 1 && layout && Array.isArray(snapshot.panes)) {
      const hidden = new Set(
        Array.isArray(snapshot.hiddenTabIds)
          ? snapshot.hiddenTabIds.filter((id): id is string => typeof id === "string")
          : [],
      );
      const previews = new Set(
        Array.isArray(snapshot.previewTabIds)
          ? snapshot.previewTabIds.filter((id): id is string => typeof id === "string")
          : [],
      );
      for (const id of savedDesktops.values()) previews.add(id);
      const seen = new Set<string>();
      const paneIds = new Set<string>();
      const valid = new Set(tabs.map((tab) => tab.id));
      const panes: WorkspacePane[] = [];
      for (const item of snapshot.panes) {
        if (
          !item ||
          typeof item.id !== "string" ||
          paneIds.has(item.id) ||
          !Array.isArray(item.tabIds)
        )
          continue;
        paneIds.add(item.id);
        const tabIds = item.tabIds
          .map((id) => (typeof id === "string" ? normalizeId(id) : id))
          .filter((id) => {
            if (typeof id !== "string" || seen.has(id) || !valid.has(id)) return false;
            seen.add(id);
            return true;
          });
        panes.push({
          id: item.id,
          tabIds,
          activeId: tabIds.includes(normalizeId(item.activeId ?? ""))
            ? normalizeId(item.activeId!)
            : (tabIds[0] ?? null),
          ...(typeof item.locked === "boolean"
            ? { locked: item.locked && !panes.some((entry) => entry.locked) }
            : {}),
        });
      }
      if (panes.length) {
        panes[0]!.tabIds.push(...tabs.filter((tab) => !seen.has(tab.id)).map((tab) => tab.id));
        const layoutIds = layoutPanes(layout);
        if (
          new Set(layoutIds).size === layoutIds.length &&
          panes.every((item) => layoutIds.includes(item.id))
        ) {
          for (const tab of tabs)
            if (tab.kind === "sidebar" && hidden.has(tab.id)) tab.hidden = true;
          for (const pane of panes) {
            const preview = pane.tabIds.find(
              (id) =>
                previews.has(id) &&
                tabs.some(
                  (tab) =>
                    tab.id === id &&
                    !tab.pinned &&
                    ["host", "settings", "about", "knownHosts"].includes(tab.kind),
                ),
            );
            const tab = tabs.find((tab) => tab.id === preview);
            if (tab) tab.preview = true;
          }
          restored = settle(panes, snapshot.activePaneId ?? panes[0]!.id, null, layout, tabs);
        }
      }
    }
  } catch {
    /* Older tabs did not store a layout. */
  }
  set({
    tabs,
    panes: [{ id: FIRST_PANE, tabIds: tabs.map((tab) => tab.id), activeId: tabs[0]?.id ?? null }],
    activePaneId: FIRST_PANE,
    activeId: tabs[0]?.id ?? null,
    split: null,
    layout: { kind: "pane", paneId: FIRST_PANE },
    ...restored,
  });
}
