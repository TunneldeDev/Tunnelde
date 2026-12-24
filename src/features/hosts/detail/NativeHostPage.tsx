import { useWorkspace } from "@/store/workspace";
import { HostEditor } from "../editor/HostEditor";
import { connectionPromptHost } from "@/features/connect/prompt";
import { useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { useTranslation } from "react-i18next";
import { HostPage, HostPageView, type HostPageServices } from "../HostPage";
import { useHostDetailRegistrations } from "./registration";
import type { HostDetailModel } from "./model";
import type { HostDetailOperation } from "./protocol";
import { useNativeReadModel, type NativeViewProps } from "@/lib/panels/native/useNativeReadModel";
import { useWindowViews } from "@/lib/panels/native/windowViews";
import { NativePanelView } from "@/components/layout/panels/NativePanelView";
import { NativeWorkspaceFrame } from "@/components/layout/NativeWorkspaceFrame";
import { useLocalPanelScope } from "@/lib/panels/local/localWorkspaceScope";
import { useWindowForwardingBinding } from "@/features/forwarding/components/WindowForwardingPanel";
import { WindowForwardingSection } from "@/features/forwarding/components/WindowForwardingSection";
import { ForwardingSurfaceBody } from "@/features/forwarding/components/ForwardingSurface";
import { ForwardingReadScope } from "@/features/forwarding/data/readScope";
import { Button } from "@/components/ui/form/Button";
import { isTauri } from "@/lib/api/ipc";
import { notifyError } from "@/lib/api/errors";
import { movePanelToWindow } from "@/lib/panels/native/windowMoves";
export const useNativeHostTitles = create<{ titles: Record<string, string> }>(() => ({
  titles: {},
}));
export function MainNativeHostPage({ tabId, hostId }: { tabId: string; hostId: string | null }) {
  const id = useHostDetailRegistrations((s) => s.entries.get(tabId));
  const record = useWindowViews((s) => s.entries.get(id ?? ""));
  const tab = useWorkspace((s) => s.tabs.find((t) => t.id === tabId));
  const draft = tab?.hostEdit;
  const restore = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!draft && restore.current) {
      restore.current.focus({ preventScroll: true });
      restore.current = null;
    }
  }, [draft]);
  const content = !isTauri() ? (
    <HostPage hostId={hostId} />
  ) : !id ? (
    <div role="status" aria-busy="true" />
  ) : (
    <NativePanelView panelId={id}>
      {record ? <HostPage hostId={hostId} /> : <div role="status" aria-busy="true" />}
    </NativePanelView>
  );
  return (
    <>
      {hostId && (
        <div
          onClickCapture={(event) => {
            if (event.target instanceof Element) restore.current = event.target.closest("button");
          }}
          style={{ display: draft ? "none" : "contents" }}
        >
          {content}
        </div>
      )}
      {draft && <HostEditor tabId={tabId} edit={draft} />}
    </>
  );
}
function Content({ client, record, model }: NativeViewProps & { model: HostDetailModel }) {
  const { t } = useTranslation();
  const { ready } = useWindowForwardingBinding(client, record);
  const detail = model.detail,
    host = detail.host;
  const returning = useRef(false);
  useEffect(() => {
    if (!detail.returnForEdit) returning.current = false;
    if (
      returning.current ||
      !detail.returnForEdit ||
      !record.lease ||
      record.staged ||
      record.moving
    )
      return;
    returning.current = true;
    void movePanelToWindow(record.panelId, "main", record.lease).catch((error) =>
      notifyError(error, { domain: "panels", operation: "returnToMain" }),
    );
  }, [detail.returnForEdit, record.panelId, record.lease, record.staged, record.moving]);
  const run = (operation: HostDetailOperation) => {
    const current = useWindowViews.getState().entries.get(record.panelId);
    if (
      !detail.target ||
      !current?.lease ||
      current.staged ||
      current.moving ||
      current.key !== record.key ||
      current.controller !== record.controller ||
      current.failed
    )
      return;
    void client
      .action(current.lease, { kind: "hostDetail", command: { operation, host: detail.target } })
      .catch((error) => notifyError(error, { domain: "hosts.detail", operation }));
  };
  const services: HostPageServices = {
    connect: () => run("connect"),
    sftp: () => run("sftp"),
    monitor: () => run("monitor"),
    processes: () => run("processes"),
    favorite: () => run("favorite"),
    edit: () => run("edit"),
    editRoute: () => run("editRoute"),
    editRdpSettings: () => run("editRdpSettings"),
    remove: () => run("delete"),
    duplicate: () => run("duplicate"),
  };
  return (
    <>
      {!detail.allowMove && (
        <div className="native-panel-interruption" role="status">
          {t("plugin.frontend.viewUnavailable")}
          <Button
            onClick={() =>
              void movePanelToWindow(record.panelId, "main").catch((error) =>
                notifyError(error, { domain: "panels", operation: "returnToMain" }),
              )
            }
          >
            {t("panels.returnToMainWindow")}
          </Button>
        </div>
      )}
      <div className="provider-content" inert={!detail.allowMove}>
        <HostPageView host={host} groupName={detail.groupName} services={services}>
          {!host?.source && host && (host.protocol ?? "ssh") === "ssh" && (
            <ForwardingReadScope value={detail.forwarding}>
              <WindowForwardingSection
                key={host.id}
                host={connectionPromptHost(host)}
                client={client}
                lease={ready?.lease}
                service={ready?.service}
                renderSurface={(surface) => (
                  <ForwardingSurfaceBody
                    {...surface}
                    renderProvider={(context) => <context.Entries />}
                  />
                )}
              />
            </ForwardingReadScope>
          )}
        </HostPageView>
      </div>
    </>
  );
}
export function NativeHostView(props: NativeViewProps) {
  const model = useNativeReadModel<HostDetailModel>(props),
    scope = useLocalPanelScope(),
    { t } = useTranslation();
  const title = model?.detail.host?.name ?? t("host.details");
  useEffect(() => {
    if (model)
      useNativeHostTitles.setState((s) =>
        s.titles[props.record.panelId] === title
          ? s
          : { titles: { ...s.titles, [props.record.panelId]: title } },
      );
  }, [model, props.record.panelId, title]);
  if (!model) return <div role="status" aria-busy="true" />;
  const content = <Content {...props} model={model} />;
  return (
    <NativePanelView panelId={props.record.panelId}>
      {scope ? (
        <NativeWorkspaceFrame scope={scope} title={title}>
          {content}
        </NativeWorkspaceFrame>
      ) : (
        content
      )}
    </NativePanelView>
  );
}
