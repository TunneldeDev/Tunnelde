import type { FloatingRect } from "@/lib/layout/floatingPanel";
import type { Host, HostProtocol, SshSession, TabKind, TabRecord, FsSource } from "@/lib/api/types";
import type { FileViewPreferences } from "@/lib/files/view";
import type { SplitDirection, PanelLayoutNode } from "@/lib/layout/types";
import type { EditorDraft } from "@/lib/editor/recovery/contracts";
import type { SidebarView } from "@/store/workspace/navigation";
import type { LayoutSize } from "@/lib/session/workspace/sidebarDock";
import type { RdpConnectionTarget } from "@/lib/api/rdp";
import type { VncTarget } from "@/lib/api/vnc";

export interface WorkspaceTab {
  id: string;
  kind: TabKind;
  title: string;
  /** Local to this open terminal tab. Never serialized or used as session identity. */
  terminalAlias?: string;
  hostId: string | null;
  pinned: boolean;
  /** One replaceable navigation preview per pane; independent of pinned tabs. */
  preview?: boolean;
  /** Collapsed docked sidebars remain in their original group and layout. */
  hidden?: boolean;
  /** Main-only editor seed and lifecycle flags. Form inputs stay in the mounted page. */
  hostEdit?: {
    initial: Host | null;
    protocol?: HostProtocol;
    groupId?: string | null;
    section?: "rdp" | "route";
    scope?: "main" | "forwarding";
    restorePreview: boolean;
    dirty: boolean;
    saving: boolean;
  };
  filePane?: FilePaneOptions;
  /** Live remote target of a file view; recomputed when its sources change. */
  fileSessionId?: string | null;
  /** All live file-pane sources; private, not part of frozen workspace v1. */
  fileSessionIds?: string[];
  /** Endpoint metadata only. Passwords are never stored in workspace records. */
  rdp?: RdpConnectionTarget;
  vnc?: VncTarget;
  forwardingHostId?: string;
}

export interface FilePaneOptions {
  source: FsSource;
  path: string | null;
  ownerSessionId: string;
  view?: FileViewPreferences;
  remoteIdentity?: { hostId: string; address: string };
  offline?: boolean;
}

export interface WorkspacePane {
  /** Same-document presentation only; never serialized into frozen workspace v1. */
  floating?: { bounds: FloatingRect | null; returnPaneId: string; order: number };
  id: string;
  tabIds: string[];
  activeId: string | null;
  locked?: boolean;
}

export type WorkspaceLayout = PanelLayoutNode;
/** Where a dragged tab lands relative to the tabs that stay behind. */
export type PanePosition = "before" | "after";

export type PageKind = "welcome" | "settings" | "about" | "updates" | "knownHosts";
export interface OpenTabOptions {
  preview?: boolean;
}

export const PAGE_TITLES: Record<PageKind, string> = {
  welcome: "welcome",
  settings: "settings",
  about: "about",
  updates: "updates",
  knownHosts: "knownHosts",
};

export const SUPPORTED_KINDS: TabKind[] = [
  "welcome",
  "host",
  "settings",
  "about",
  "updates",
  "knownHosts",
  "sidebar",
  "rdp",
  "vnc",
  "forwardingHost",
];

export const FIRST_PANE = "pane-1";
// Persist an empty default group without exposing a synthetic workspace tab.
export const WORKSPACE_LAYOUT_RECORD_ID = "workspace:layout";

export interface WorkspaceStore {
  tabs: WorkspaceTab[];
  panes: WorkspacePane[];
  activePaneId: string;
  activeId: string | null;
  split: SplitDirection | null;
  layout: WorkspaceLayout;
  openPage: (kind: PageKind, options?: OpenTabOptions) => void;
  openSidebar: (view: SidebarView) => void;
  toggleDockedSidebar: (view: SidebarView) => void;
  /** Hide a page tab after its live native owner moved to another window.
   * The tab record is retained so returning the panel can restore its slot. */
  hideTab: (id: string) => void;
  returnSidebar: (view: SidebarView) => void;
  forgetSidebar: (view: SidebarView) => void;
  openHost: (host: Host, options?: OpenTabOptions) => void;
  openForwardingHost: (host: Host) => void;
  openTerminal: (session: SshSession, options?: { replaceHostPreview?: boolean }) => void;
  openRemoteDesktop: (target: RdpConnectionTarget, fromHostId?: string) => void;
  openVncDesktop: (target: VncTarget, fromHostId?: string) => void;
  openSftp: (session: SshSession) => void;
  openFilePane: (options: FilePaneOptions, title: string) => string;
  retainFilePane: (tabId: string, options: FilePaneOptions, title: string) => void;
  setFileSession: (tabId: string, sessionId: string | null, sessionIds?: string[]) => void;
  openEditor: (session: SshSession, path: string) => void;
  openSettingsEditor: () => void;
  openLocalEditor: (path: string) => void;
  restoreEditorDraft: (draft: EditorDraft) => void;
  openHistory: (session: SshSession) => void;
  openMonitor: (session: SshSession) => void;
  openProcesses: (session: SshSession) => void;
  openPluginView: (
    pluginId: string,
    viewId: string,
    title: string,
    options?: OpenTabOptions,
  ) => void;
  openPluginDetail: (
    sourceId: string,
    pluginId: string,
    title: string,
    options?: OpenTabOptions,
  ) => void;
  keepTab: (id: string) => void;
  closeSession: (sessionId: string) => void;
  close: (id: string) => void;
  closeOthers: (id: string) => void;
  activate: (id: string) => void;
  activatePane: (paneId: string) => void;
  togglePaneLock: (paneId: string) => void;
  togglePin: (id: string) => void;
  reorder: (from: number, to: number) => void;
  splitTab: (
    tabId: string,
    direction: SplitDirection,
    position?: PanePosition,
    targetPaneId?: string,
    preferredSize?: LayoutSize,
  ) => void;
  resizeSplit: (id: string, ratio: number) => void;
  resizeSplits: (ratios: Record<string, number>) => void;
  moveTab: (tabId: string, targetPaneId: string, beforeTabId?: string | null) => void;
  reorderTab: (tabId: string, beforeTabId: string | null) => void;
  closePane: (paneId: string) => void;
  floatTab: (tabId: string) => void;
  dockPane: (paneId: string) => void;
  setFloatingBounds: (paneId: string, bounds: FloatingRect | null) => void;
  hydrate: (records: TabRecord[]) => void;
  removeHost: (hostId: string) => void;
  renameHost: (hostId: string, title: string) => void;
  renameTab: (tabId: string, title: string) => void;
  setTerminalAlias: (tabId: string, alias: string) => void;
  ensureWelcome: () => void;
}

export interface PanesState {
  panes: WorkspacePane[];
  activePaneId: string;
  activeId: string | null;
  split: SplitDirection | null;
  layout: WorkspaceLayout;
}
