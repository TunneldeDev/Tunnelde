import { NativeWorkspaceFrame } from "@/components/layout/NativeWorkspaceFrame";
import type { TerminalViewServices } from "../runtime/terminalViewServices";
import { useEffect, useLayoutEffect, useState } from "react";
import { create } from "zustand";
import { useTranslation } from "react-i18next";
import { TerminalPage, TerminalPageView } from "./TerminalPage";
import { TerminalSurface } from "./TerminalSurface";
import { createTerminalViewBinding } from "../runtime/terminalViewBinding";
import type { TerminalWindowModel } from "../runtime/terminalWindowModel";
import { useNativeReadModel, type NativeViewProps } from "@/lib/panels/native/useNativeReadModel";
import { useWindowViews, windowViews } from "@/lib/panels/native/windowViews";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { NativePanelView } from "@/components/layout/panels/NativePanelView";
import { useLocalPanelScope } from "@/lib/panels/local/localWorkspaceScope";
import { visibleLocalPanelLayout } from "@/lib/panels/local/localWorkspace";
import { tabNavigationTarget } from "@/lib/keyboard/tabNavigation";
import { movePanelToWindow } from "@/lib/panels/native/windowMoves";
import { isTauri } from "@/lib/api/ipc";
import { toast } from "@/store/ui/toasts";
import { presentError } from "@/lib/api/errors";

export const useNativeTerminalTitles = create<{ titles: Record<string, string> }>(() => ({
  titles: {},
}));
const silentPresentation = () => {};
const BuiltinSurface: NonNullable<TerminalViewServices["Surface"]> = ({ children }) => (
  <>{children}</>
);

/** Main waits for its native binding BEFORE the first terminal attach. Rendering
 * a legacy PTY and later remounting it here would lose its already-rendered screen. */
export function MainNativeTerminalPage({
  sessionId,
  active,
}: {
  sessionId: string;
  active: boolean;
}) {
  const available = usePanelWindows((state) => state.available);
  const record = useWindowViews((state) => state.entries.get(`terminal:${sessionId}`));
  const client = windowViews()?.client;
  if (!isTauri()) return <TerminalPage sessionId={sessionId} active={active} />;
  if (!available || !client) return <div role="status" aria-busy="true" />;
  if (!record)
    return (
      <NativePanelView panelId={`terminal:${sessionId}`}>
        <div role="status" aria-busy="true" />
      </NativePanelView>
    );
  return (
    <NativeTerminalView
      client={client}
      record={record}
      presented={silentPresentation}
      active={active}
    />
  );
}
function TerminalRenderer({
  client,
  record,
  model,
  active,
}: NativeViewProps & { model: TerminalWindowModel; active: boolean }) {
  const [binding] = useState(() => createTerminalViewBinding(client, record, model));
  const local = useLocalPanelScope();
  const runTabCommand = (id: string) => {
    if (!local || !active || !record.lease || record.staged || record.moving) return false;
    const { groups, floating } = visibleLocalPanelLayout(local.workspace.store.getState());
    const group = groups.find((item) => item.active === record.panelId);
    if (!group && !floating.includes(record.panelId)) return false;
    if (id === "tab.close") {
      // Match the satellite close button: return this view without disconnecting its PTY.
      void movePanelToWindow(record.panelId, "main", record.lease).catch((error) =>
        toast(presentError(error), "error"),
      );
      return true;
    }
    const target = group && tabNavigationTarget(id, group.panels, group.active);
    if (!target) return false;
    if (target !== record.panelId) local.workspace.activate(target);
    return true;
  };
  useLayoutEffect(() => {
    binding.mount();
    return () => binding.dispose();
  }, [binding]);
  useLayoutEffect(() => {
    binding.update(model);
    binding.activate(record.staged ? undefined : record.lease);
  }, [binding, model, record]);
  const Surface = client.windowId === "main" ? TerminalSurface : BuiltinSurface;
  return (
    <TerminalPageView
      sessionId={model.terminal.session.id}
      active={active && !record.staged}
      services={{
        ...binding.services,
        runTabCommand: local && model.platform === "windows" ? runTabCommand : undefined,
        session: model.terminal.session,
        disconnecting: model.terminal.disconnecting,
        closed: model.terminal.closed,
        staged: record.staged,
        Surface,
      }}
    />
  );
}
export function NativeTerminalView(props: NativeViewProps & { active?: boolean }) {
  const { t } = useTranslation();
  const local = useLocalPanelScope();
  const model = useNativeReadModel<TerminalWindowModel>(props);
  useEffect(() => {
    if (!model) return;
    useNativeTerminalTitles.setState((state) =>
      state.titles[props.record.panelId] === model.terminal.session.title
        ? state
        : { titles: { ...state.titles, [props.record.panelId]: model.terminal.session.title } },
    );
  }, [model, props.record.panelId]);
  if (!model) return <div role="status" aria-busy="true" />;
  const content = (
    <>
      {props.client.windowId !== "main" && model.terminal.providerSelected ? (
        <div className="native-panel-interruption" role="status">
          {t("plugin.frontend.viewUnavailable")}
          <button
            type="button"
            onClick={() => {
              void movePanelToWindow(props.record.panelId, "main").catch((error) =>
                toast(presentError(error), "error"),
              );
            }}
          >
            {t("panels.returnToMainWindow")}
          </button>
        </div>
      ) : null}
      <TerminalRenderer {...props} model={model} active={props.active ?? local?.visible ?? true} />
    </>
  );
  return (
    <NativePanelView panelId={props.record.panelId}>
      {local ? (
        <NativeWorkspaceFrame scope={local} title={model.terminal.session.title}>
          {content}
        </NativeWorkspaceFrame>
      ) : (
        content
      )}
    </NativePanelView>
  );
}
