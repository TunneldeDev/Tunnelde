import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { useHosts } from "@/store/hosts/hosts";
import { useWorkspace } from "@/store/workspace";
import { dropTab, settle, withActiveTab } from "@/store/workspace/layout";
import { closeRemoteDesktop } from "@/store/workspace/remoteDesktop";
import type { WorkspaceTab } from "@/store/workspace/model";

// A delayed satellite request cannot close a newer connection in the same tab.
export async function returnFromRdpWindow(
  panelId: string,
  expected: Pick<RdpSessionSnapshot, "generation" | "revision">,
) {
  const current = await rdpApi.session(panelId.slice(4));
  if (
    current
      ? current.status !== "disconnected" ||
        current.generation !== expected.generation ||
        current.revision !== expected.revision
      : expected.generation !== 0 || expected.revision !== 0
  )
    throw new Error("panel.window.staleOwner");
  returnToHost(panelId);
  return null;
}

export function returnToHost(panelId: string) {
  const state = useWorkspace.getState();
  const tab = state.tabs.find((item) => item.id === panelId && item.kind === "rdp");
  if (!tab?.hostId) return;
  const host = useHosts.getState().hosts.find((item) => item.id === tab.hostId && !item.source);
  if (!host) return state.close(panelId);

  const id = `host:${host.id}`;
  const existing = state.panes.find((pane) => pane.tabIds.includes(id));
  const origin = state.panes.find((pane) => pane.tabIds.includes(panelId));
  if (!origin) return;
  const focused = origin.activeId === panelId && state.activePaneId === origin.id;
  const details: WorkspaceTab = {
    id,
    kind: "host",
    title: host.name,
    hostId: host.id,
    pinned: tab.pinned,
    preview: !tab.pinned && !state.tabs.some((t) => t.preview && origin.tabIds.includes(t.id)),
  };
  const tabs = existing
    ? state.tabs.filter((item) => item !== tab)
    : state.tabs.map((item) => (item === tab ? details : item));
  const panes = existing
    ? dropTab(state.panes, panelId)
    : state.panes.map((pane) =>
        pane !== origin
          ? pane
          : {
              ...pane,
              tabIds: pane.tabIds.map((key) => (key === panelId ? id : key)),
              activeId: pane.activeId === panelId ? id : pane.activeId,
            },
      );
  const activate = focused && existing;
  useWorkspace.setState({
    tabs,
    ...settle(
      activate ? withActiveTab(panes, existing.id, id) : panes,
      activate ? existing.id : state.activePaneId,
      state.split,
      state.layout,
      tabs,
    ),
  });
  closeRemoteDesktop(tab);
}
