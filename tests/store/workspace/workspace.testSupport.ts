import { panelPresentation } from "@/store/workspace/panelPresentation";
import { SIDEBAR_VIEWS } from "@/lib/session/workspace/sidebarDock";
import { beforeEach } from "vitest";

import type { Host, SshSession, TabRecord } from "@/lib/api/types";
import { useWorkspace } from "@/store/workspace";

import { useNavigation } from "@/store/workspace/navigation";

const state = () => useWorkspace.getState();
const host = (id: string, name: string): Host => ({
  id,
  groupId: null,
  name,
  host: `${id}.example.com`,
  port: 22,
  username: "root",
  authMethod: "password",
  keyPath: null,
  favorite: false,
  color: null,
  tags: [],
  note: null,
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const session = (id: string, title: string): SshSession => ({
  id,
  hostId: "a",
  title,
  address: "root@example.com:22",
  cols: 120,
  rows: 32,
  connectedAt: 0,
});
const record = (id: string, kind: TabRecord["kind"], hostId: string | null = null): TabRecord => ({
  id,
  kind,
  title: id,
  hostId,
  sortOrder: 0,
  pinned: false,
  state: null,
});
beforeEach(() => {
  for (const view of SIDEBAR_VIEWS)
    panelPresentation(view).setState({ open: false, preferred: null });
  useNavigation.setState({
    activeSidebar: "hosts",
    sidebarVisible: true,
    visitedSidebars: ["hosts"],
  });
  useWorkspace.setState({
    tabs: [],
    panes: [{ id: "pane-1", tabIds: [], activeId: null }],
    activePaneId: "pane-1",
    activeId: null,
    split: null,
    layout: { kind: "pane", paneId: "pane-1" },
  });
});

export { host, record, session, state };
