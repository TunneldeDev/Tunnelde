import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { NativePanelView } from "@/components/layout/panels/NativePanelView";
import { NativeWorkspaceFrame } from "@/components/layout/NativeWorkspaceFrame";
import { useLocalPanelScope } from "@/lib/panels/local/localWorkspaceScope";
import { useNativeReadModel, type NativeViewProps } from "@/lib/panels/native/useNativeReadModel";
import {
  useWindowViews,
  windowViews,
  type WindowViewRecord,
} from "@/lib/panels/native/windowViews";
import { isTauri } from "@/lib/api/ipc";
import type { RdpConnectionTarget } from "@/lib/api/rdp";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { WindowModelAppearance } from "@/app/windows/panelReadModels";
import { RdpDesktopPage } from "./RdpDesktopPage";
import { createRdpWindowServices } from "./windowServices";
import { useNativeRdpTitle } from "./nativeTitles";
import { returnToHost } from "./returnToHost";

export interface RdpWindowModel extends WindowModelAppearance {
  target: RdpConnectionTarget;
  fromHost: boolean;
}

function BoundDesktop({
  client,
  record,
  target,
  fromHost,
  active,
  visible,
}: {
  client: PanelWindowClient;
  record: WindowViewRecord;
  target: RdpConnectionTarget;
  fromHost: boolean;
  active: boolean;
  visible: boolean;
}) {
  const services = useMemo(
    () =>
      createRdpWindowServices(client, () => {
        const current = useWindowViews.getState().entries.get(record.panelId);
        if (!current || current.controller !== record.controller || current.key !== record.key)
          throw new Error("panel.window.staleOwner");
        return current;
      }),
    [client, record.controller, record.key, record.panelId],
  );
  const usable = !record.staged && !record.moving && !record.failed;
  return (
    <RdpDesktopPage
      sessionId={record.panelId.slice(4)}
      target={target}
      services={services}
      onReturnToHost={fromHost ? services.returnToHost : undefined}
      active={active && usable}
      visible={visible && usable}
    />
  );
}

export function MainNativeRdpPage({
  sessionId,
  target,
  fromHost = !!target.hostId,
  active,
  visible,
}: {
  sessionId: string;
  target: RdpConnectionTarget;
  fromHost?: boolean;
  active: boolean;
  visible: boolean;
}) {
  const panelId = `rdp:${sessionId}`;
  const record = useWindowViews((state) => state.entries.get(panelId));
  const client = windowViews()?.client;
  if (!isTauri())
    return (
      <RdpDesktopPage
        {...{ sessionId, target, active, visible }}
        onReturnToHost={fromHost ? () => returnToHost(panelId) : undefined}
      />
    );
  return (
    <NativePanelView panelId={panelId}>
      {record && client ? (
        <BoundDesktop {...{ client, record, target, fromHost, active, visible }} />
      ) : (
        <div role="status" aria-busy="true" />
      )}
    </NativePanelView>
  );
}

export function NativeRdpView(props: NativeViewProps) {
  const model = useNativeReadModel<RdpWindowModel>(props);
  const title = useNativeRdpTitle(props.record, model?.target);
  const scope = useLocalPanelScope();
  const { t } = useTranslation();
  if (!model) return <div role="status" aria-busy="true" />;
  const content = (
    <BoundDesktop
      client={props.client}
      record={props.record}
      target={model.target}
      fromHost={model.fromHost}
      visible={scope?.visible ?? true}
      active={scope?.visible ?? true}
    />
  );
  return (
    <NativePanelView panelId={props.record.panelId}>
      {scope ? (
        <NativeWorkspaceFrame scope={scope} title={title ?? t("rdp.title")}>
          {content}
        </NativeWorkspaceFrame>
      ) : (
        content
      )}
    </NativePanelView>
  );
}
