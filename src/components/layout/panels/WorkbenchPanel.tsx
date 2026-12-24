import { startLocalPanelDrag, endLocalPanelDrag } from "@/lib/panels/local/localPanelDrag";
import { useStore } from "zustand";
import { useLocalPanelScope } from "@/lib/panels/local/localWorkspaceScope";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { movePanelToWindow } from "@/lib/panels/native/windowMoves";
import { toast } from "@/store/ui/toasts";
import { presentError } from "@/lib/api/errors";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { GripVertical, Pin, RotateCcw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/ui/form/Button";
import { HelpPresentationProvider } from "@/components/ui/form/HelpHint";
import { PanelFrame } from "./PanelFrame";
import { panelActionsContainer, tabBarPanelActionsContainer } from "./panelSlots";
import { SidebarDockControls, SidebarTitle } from "../sidebar/SidebarDockControls";
import {
  sidebarLabel,
  SIDEBAR_MIME,
  sidebarTabId,
  TAB_MIME,
} from "@/lib/session/workspace/sidebarDock";
import { panelPresentation } from "@/store/workspace/panelPresentation";
import type { SidebarView } from "@/store/workspace/navigation";
import { restorePanelFocus } from "@/lib/panels/state/focus";
import { closePanel, type PanelPresentation } from "@/lib/panels/presentation/controller";
import "./workbenchPanel.css";

const PanelScope = createContext<{
  view: SidebarView;
  location: PanelPresentation;
  visible: boolean;
} | null>(null);
export function useWorkbenchPanel() {
  return useContext(PanelScope);
}

/** Optional feature header; the integrated panel relocates its actions into shared chrome. */
export function PanelHeader({
  view,
  children,
  managed = false,
  tabBarActions = false,
}: {
  view: SidebarView;
  children?: ReactNode;
  managed?: boolean;
  tabBarActions?: boolean;
}) {
  const scope = useWorkbenchPanel();
  const { t } = useTranslation();
  if (managed || scope?.view === view) {
    if (tabBarActions && scope?.location === "workspace")
      return children ? createPortal(children, tabBarPanelActionsContainer(view)) : null;
    return children ? createPortal(children, panelActionsContainer(view)) : null;
  }
  return (
    <header className="sidebar__head" role="toolbar" aria-label={sidebarLabel(view, t)}>
      <SidebarTitle view={view}>{sidebarLabel(view, t)}</SidebarTitle>
      {children}
      <SidebarDockControls view={view} />
    </header>
  );
}

/** Default integrated panel. Content has one retained owner regardless of presentation. */
export function WorkbenchPanel({
  view,
  location: requestedLocation,
  visible: requestedVisible,
  children,
}: {
  view: SidebarView;
  location: PanelPresentation;
  visible: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const local = useLocalPanelScope();
  const location = local?.location ?? requestedLocation;
  const visible = requestedVisible && (local?.visible ?? true);
  const windowId = usePanelWindows((state) => state.windowId);
  const close = () => {
    if (windowId === "main") closePanel(view);
    else void movePanelToWindow(view, "main").catch((error) => toast(presentError(error), "error"));
  };
  const store = local?.floating ?? panelPresentation(view);
  const pinned = useStore(store, (state) => state.pinned);
  const bounds = useStore(store, (state) => state.bounds);
  const panel = useRef<HTMLElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const focusBeforeOpen = useRef<HTMLElement | null>(null);
  const scope = useMemo(() => ({ view, location, visible }), [view, location, visible]);
  useLayoutEffect(() => {
    actions.current?.append(panelActionsContainer(view));
  }, [view]);
  useEffect(() => {
    const restored = restorePanelFocus(view);
    if (!visible || location !== "floating") return;
    const currentPanel = panel.current;
    focusBeforeOpen.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!restored) closeButton.current?.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (
        (!active || active === document.body || currentPanel?.contains(active)) &&
        focusBeforeOpen.current?.isConnected
      )
        focusBeforeOpen.current.focus({ preventScroll: true });
    };
  }, [view, visible, location]);
  useEffect(() => {
    if (!visible || location !== "floating" || pinned) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || panel.current?.contains(event.target)) return;
      // Opening the activity bar menu must leave unpinned panels in place.
      if (
        event.target.closest("[data-activity-menu]") ||
        ((event.button === 2 || event.ctrlKey) && event.target.closest(".activitybar"))
      )
        return;
      if (event.target.closest("[data-panel-trigger]")?.getAttribute("data-panel-trigger") === view)
        return;
      if (
        event.target.closest(
          '[role="dialog"][aria-modal="true"], .context-menu, .td-menu, .td-tooltip',
        )
      )
        return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (windowId === "main") store.getState().close();
      else
        void movePanelToWindow(view, "main").catch((error) => toast(presentError(error), "error"));
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [visible, location, pinned, store, view, windowId]);
  return (
    <PanelScope.Provider value={scope}>
      <HelpPresentationProvider value="tooltip">
        <PanelFrame
          frameRef={panel}
          floating={location === "floating"}
          visible={visible}
          location={location}
          label={sidebarLabel(view, t)}
          panelId={view}
          bounds={bounds}
          onBounds={store.getState().setBounds}
          onEscape={close}
          header={(floating) => (
            <header
              className={`workbench-panel__head${location === "workspace" ? " is-business-only" : ""}`}
              role="toolbar"
              aria-label={sidebarLabel(view, t)}
            >
              {location === "floating" ? (
                <button
                  type="button"
                  className="workbench-panel__drag"
                  title={t("panels.moveHint")}
                  {...floating.handle("move")}
                  onDoubleClick={floating.reset}
                >
                  <span
                    draggable
                    data-panel-drag-handle
                    onDragEnd={endLocalPanelDrag}
                    className="workbench-panel__dock-grip"
                    title={t("docking.dragHint")}
                    onPointerDown={(event) => event.stopPropagation()}
                    onDragStart={(event) => {
                      if (local) {
                        startLocalPanelDrag(local.workspace, view, event.dataTransfer);
                        return;
                      }
                      event.dataTransfer.setData(TAB_MIME, sidebarTabId(view));
                      event.dataTransfer.setData(SIDEBAR_MIME, view);
                      event.dataTransfer.effectAllowed = "move";
                    }}
                  >
                    <GripVertical size={12} />
                  </span>
                  <strong>{sidebarLabel(view, t)}</strong>
                </button>
              ) : location === "sidebar" ? (
                <SidebarTitle view={view}>{sidebarLabel(view, t)}</SidebarTitle>
              ) : (
                <span className="workbench-panel__spacer" />
              )}
              <div ref={actions} className="workbench-panel__action-slot" />
              {location !== "workspace" && <SidebarDockControls view={view} />}
              {location === "floating" ? (
                <>
                  <IconButton size="sm" label={t("panels.resetLayout")} onClick={floating.reset}>
                    <RotateCcw size={13} />
                  </IconButton>
                  <IconButton
                    size="sm"
                    label={t("panels.keepOpen")}
                    active={pinned}
                    onClick={store.getState().togglePinned}
                  >
                    <Pin size={13} />
                  </IconButton>
                </>
              ) : null}
              {location !== "workspace" && (
                <IconButton size="sm" ref={closeButton} label={t("common.close")} onClick={close}>
                  <X size={14} />
                </IconButton>
              )}
            </header>
          )}
        >
          {children}
        </PanelFrame>
      </HelpPresentationProvider>
    </PanelScope.Provider>
  );
}
