import {
  Activity,
  Blocks,
  Download,
  FileText,
  FolderTree,
  History,
  Home,
  Info,
  List,
  Monitor,
  Network,
  PanelLeft,
  Server,
  Settings as SettingsIcon,
  ShieldCheck,
  Terminal,
} from "lucide-react";

import type { ComponentType } from "react";

import { useLayoutEffect, useRef } from "react";

import { useTranslation } from "react-i18next";

import { tabBarPanelActionsContainer } from "../panels/panelSlots";

import { type SidebarView } from "@/store/workspace/navigation";

import { editorHasPendingChanges, useEditors } from "@/store/editors";

import { sidebarLabel, sidebarViewOf } from "@/lib/session/workspace/sidebarDock";

import { type WorkspaceLayout, type WorkspaceTab } from "@/store/workspace";
export function topCornerPane(layout: WorkspaceLayout, side: "left" | "right"): string {
  if (layout.kind === "pane") return layout.paneId;
  return topCornerPane(
    layout.direction === "column" || side === "left" ? layout.first : layout.second,
    side,
  );
}

export const ICONS: Record<WorkspaceTab["kind"], ComponentType<{ size?: number }>> = {
  vnc: Monitor,
  welcome: Home,
  host: Server,
  settings: SettingsIcon,
  about: Info,
  updates: Download,
  terminal: Terminal,
  sftp: FolderTree,
  editor: FileText,
  history: History,
  monitor: Activity,
  processes: List,
  pluginView: Blocks,
  pluginDetail: Blocks,
  rdp: Monitor,
  knownHosts: ShieldCheck,
  sidebar: PanelLeft,
  forwardingHost: Network,
};

export const NAMED: WorkspaceTab["kind"][] = [
  "vnc",
  "host",
  "terminal",
  "sftp",
  "editor",
  "history",
  "monitor",
  "processes",
  "pluginView",
  "pluginDetail",
  "forwardingHost",
  "rdp",
];

export const NAV_KEYS = {
  welcome: "nav.welcome",
  settings: "nav.settings",
  about: "nav.about",
  updates: "nav.updates",
  knownHosts: "nav.knownHosts",
} as const;

export function TabLabel({ tab }: { tab: WorkspaceTab }) {
  const { t } = useTranslation();
  const dirty = useEditors((state) => {
    const entry = state.entries[tab.id];
    return !!entry && !entry.loading && editorHasPendingChanges(entry);
  });
  const sidebar = tab.kind === "sidebar" ? sidebarViewOf(tab.id) : null;
  if (sidebar) return <>{sidebarLabel(sidebar, t)}</>;
  if (NAMED.includes(tab.kind)) {
    return (
      <>
        {tab.terminalAlias ?? tab.title}
        {dirty || tab.hostEdit?.dirty ? " •" : ""}
      </>
    );
  }
  return <>{t(NAV_KEYS[tab.kind as keyof typeof NAV_KEYS])}</>;
}

export function TabBarBusinessActions({ view }: { view: SidebarView }) {
  const mount = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const current = mount.current;
    if (!current) return;
    const target = tabBarPanelActionsContainer(view);
    if (target.parentElement !== current) current.append(target);
    return () => {
      if (target.parentElement === current) target.remove();
    };
  }, [view]);
  return <div ref={mount} className="pane__business-actions-mount" />;
}
