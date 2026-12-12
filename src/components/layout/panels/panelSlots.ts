import type { SidebarView } from "@/store/workspace/navigation";

const actions = new Map<SidebarView, HTMLDivElement>();
export function panelActionsContainer(view: SidebarView) {
  let node = actions.get(view);
  if (!node) {
    node = document.createElement("div");
    node.className = "workbench-panel__business-actions";
    actions.set(view, node);
  }
  return node;
}

const tabBarActions = new Map<SidebarView, HTMLDivElement>();
export function tabBarPanelActionsContainer(view: SidebarView) {
  let node = tabBarActions.get(view);
  if (!node) {
    node = document.createElement("div");
    node.className = "pane__business-actions";
    tabBarActions.set(view, node);
  }
  return node;
}
