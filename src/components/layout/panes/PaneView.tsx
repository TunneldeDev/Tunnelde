import { panelDropZone as zoneOf, type PanelDropZone as DropHint } from "@/lib/layout/dropZone";

import { useEffect, useRef, useState } from "react";

import { PanelFrame } from "../panels/PanelFrame";

import { TabContent } from "@/components/layout/panes/TabContent";

import { EmptyState } from "@/components/ui/display/Misc";

import { cn } from "@/lib/text/format";

import { isWorkspaceDrag, readWorkspaceDrop } from "@/lib/session/drag/workspaceDrag";

import { useWorkspace, type SplitDirection, type WorkspacePane } from "@/store/workspace";
import { TabStrip } from "./PaneTabStrip";

export { TAB_MIME } from "@/lib/session/workspace/sidebarDock";

export { panelDropZone as zoneOf } from "@/lib/layout/dropZone";

export function PaneView({ pane, active }: { pane: WorkspacePane; active: boolean }) {
  const tabs = useWorkspace((state) => state.tabs);
  const activatePane = useWorkspace((state) => state.activatePane);
  const moveTab = useWorkspace((state) => state.moveTab);
  const splitTab = useWorkspace((state) => state.splitTab);
  const [hint, setHint] = useState<DropHint | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const isFloating = !!pane.floating;

  const activeTab = tabs.find((tab) => tab.id === pane.activeId) ?? null;

  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const over = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer || !isWorkspaceDrag(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setHint(zoneOf(element, event));
    };
    const leave = (event: globalThis.DragEvent) => {
      if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget))
        setHint(null);
    };
    const drop = (event: globalThis.DragEvent) => {
      const dropped = readWorkspaceDrop(event.dataTransfer);
      if (!dropped) return;
      event.preventDefault();
      event.stopPropagation();
      setHint(null);
      const zone = zoneOf(element, event);
      if (!zone || isFloating) {
        moveTab(dropped.tabId, pane.id);
        dropped.finish();
        return;
      }
      const direction: SplitDirection = zone === "left" || zone === "right" ? "row" : "column";
      splitTab(
        dropped.tabId,
        direction,
        zone === "left" || zone === "top" ? "before" : "after",
        pane.id,
        dropped.size,
      );
      dropped.finish();
    };
    // Page contents live in stable portals; native listeners follow their actual
    // group rather than the React tree that owns their component instance.
    element.addEventListener("dragover", over);
    element.addEventListener("dragleave", leave);
    element.addEventListener("drop", drop);
    return () => {
      element.removeEventListener("dragover", over);
      element.removeEventListener("dragleave", leave);
      element.removeEventListener("drop", drop);
    };
  }, [pane.id, isFloating, moveTab, splitTab]);

  const content = (
    <div ref={body} className="pane__body">
      {activeTab ? (
        <TabContent paneId={pane.id} />
      ) : (
        <div className="page">
          <EmptyState title="—" />
        </div>
      )}
      {hint ? <div className={cn("pane__drop", `is-${hint}`)} aria-hidden="true" /> : null}
    </div>
  );
  return (
    <section
      className={cn("pane", active && "is-active")}
      data-pane-id={pane.id}
      onPointerDown={() => activatePane(pane.id)}
      onFocusCapture={() => activatePane(pane.id)}
    >
      {pane.floating ? (
        <PanelFrame
          floating
          location="floating"
          label={activeTab?.title ?? ""}
          panelId={`workspace:${pane.id}`}
          bounds={pane.floating.bounds}
          onBounds={(bounds) => useWorkspace.getState().setFloatingBounds(pane.id, bounds)}
          onEscape={() => useWorkspace.getState().dockPane(pane.id)}
          header={(geometry) => <TabStrip pane={pane} geometry={geometry} />}
        >
          {content}
        </PanelFrame>
      ) : (
        <>
          <TabStrip pane={pane} />
          {content}
        </>
      )}
    </section>
  );
}
