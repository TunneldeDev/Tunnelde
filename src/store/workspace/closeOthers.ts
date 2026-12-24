import i18n from "@/i18n/i18n";
import { useEditors } from "../editors";
import { useDialogs } from "../ui/dialogs";
import {
  panelSessionIds,
  releaseClosedPanelSessions,
} from "@/lib/session/workspace/panelLifecycle";
import { closeRemoteDesktop } from "./remoteDesktop";
import { settle } from "./layout";
import { useWorkspace } from "./index";
export function closeOthers(id: string) {
  const state = useWorkspace.getState();
  const origin = state.panes.find((item) => item.tabIds.includes(id));
  if (!origin) return;
  const removed = state.tabs.filter(
    (tab) => origin.tabIds.includes(tab.id) && tab.id !== id && !tab.pinned && !tab.hidden,
  );
  const candidates = removed.flatMap(panelSessionIds);
  if (removed.some((tab) => tab.hostEdit?.saving)) return;
  const commit = () => {
    const removedIds = new Set(
      removed.filter((tab) => tab.kind !== "sidebar").map((tab) => tab.id),
    );
    const collapsedIds = new Set(
      removed.filter((tab) => tab.kind === "sidebar").map((tab) => tab.id),
    );
    for (const tab of removed) if (tab.kind === "editor") useEditors.getState().discard(tab.id);
    useWorkspace.setState((current) => {
      const tabs = current.tabs
        .filter((tab) => !removedIds.has(tab.id))
        .map((tab) => (collapsedIds.has(tab.id) ? { ...tab, hidden: true } : tab));
      const panes = current.panes.map((item) =>
        item.id === origin.id
          ? {
              ...item,
              tabIds: item.tabIds.filter((tabId) => !removedIds.has(tabId)),
              activeId: id,
            }
          : item,
      );
      return { tabs, ...settle(panes, origin.id, current.split, current.layout, tabs) };
    });
    removed.forEach(closeRemoteDesktop);
    releaseClosedPanelSessions(candidates);
  };
  const dirty = removed.filter(
    (tab) =>
      tab.hostEdit?.dirty || (tab.kind === "editor" && useEditors.getState().isDirty(tab.id)),
  );
  if (!dirty.length) {
    commit();
    return;
  }
  useDialogs.getState().confirm({
    title: i18n.t("editor.discardTitle"),
    body: i18n.t("editor.discardBody", { name: dirty.map((tab) => tab.title).join(", ") }),
    confirmLabel: i18n.t("editor.discard"),
    danger: true,
    onConfirm: commit,
  });
}
