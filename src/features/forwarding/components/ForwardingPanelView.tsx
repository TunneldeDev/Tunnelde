import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Network, Server } from "lucide-react";
import type { ConnectionPromptHost } from "@/features/connect/prompt";
import { HOST_MIME } from "@/components/layout/hosts/HostRow";
import { PanelHeader } from "@/components/layout/panels/WorkbenchPanel";
import { EmptyState } from "@/components/ui/display/Misc";
import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import { useContextMenu } from "@/store/ui/contextMenu";
import type { ForwardInfo } from "../model/contract";
import type { ForwardingReadData } from "../data/readModel";
import "../forwarding-panel.css";

export interface ForwardingPanelViewProps<H extends Pick<ConnectionPromptHost, "id" | "name">> {
  hosts: readonly H[];
  hostsLoading: boolean;
  sessions: ForwardingReadData["sessions"];
  rules: readonly ForwardInfo[];
  /** Already rendered by the owner; never interpret an error as authority. */
  error: string | null;
  onOpenHost: (host: H) => void;
  onMoveHost?: (dragId: string, targetId: string, position: "before" | "after") => void;
  toolbar?: ReactNode;
  hostActions?: (host: H) => MenuAction[];
}

function ForwardingHostRow<H extends Pick<ConnectionPromptHost, "id" | "name">>({
  host,
  active,
  actions,
  onOpenHost,
  onMoveHost,
}: {
  host: H;
  active: number;
  actions: MenuAction[];
  onOpenHost: (host: H) => void;
  onMoveHost?: (dragId: string, targetId: string, position: "before" | "after") => void;
}) {
  const { t } = useTranslation();
  const openMenu = useContextMenu((state) => state.open);
  const [over, setOver] = useState<"before" | "after" | null>(null);
  return (
    <div
      className={`forwarding-panel__host${over ? " is-drop" : ""}`}
      data-forwarding-host-id={host.id}
      draggable={!!onMoveHost}
      style={
        over
          ? { boxShadow: `inset 0 ${over === "before" ? "2px" : "-2px"} 0 var(--td-accent)` }
          : undefined
      }
      onDragStart={(event) => {
        if (
          !onMoveHost ||
          (event.target instanceof Element &&
            event.target.closest("button, [role='menu']") &&
            !event.target.closest(".forwarding-panel__host-button"))
        ) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(HOST_MIME, host.id);
        event.dataTransfer.effectAllowed = "move";
        event.stopPropagation();
      }}
      onDragOver={(event) => {
        if (!onMoveHost || !event.dataTransfer.types.includes(HOST_MIME)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        const bounds = event.currentTarget.getBoundingClientRect();
        setOver(event.clientY < bounds.top + bounds.height / 2 ? "before" : "after");
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(event) => {
        const dragged = event.dataTransfer.getData(HOST_MIME);
        setOver(null);
        if (!onMoveHost || !dragged || dragged === host.id) return;
        event.preventDefault();
        event.stopPropagation();
        const bounds = event.currentTarget.getBoundingClientRect();
        onMoveHost(
          dragged,
          host.id,
          event.clientY < bounds.top + bounds.height / 2 ? "before" : "after",
        );
      }}
      onContextMenu={(event) => {
        if (!actions.length) return;
        event.preventDefault();
        event.stopPropagation();
        openMenu(
          event.clientX,
          event.clientY,
          actions,
          event.currentTarget.querySelector("button"),
        );
      }}
    >
      <button
        type="button"
        className="forwarding-panel__host-button"
        onClick={() => onOpenHost(host)}
      >
        <Server size={14} aria-hidden="true" />
        <span>{host.name}</span>
        {active > 0 && (
          <small className="is-running">
            {active} {t("forward.running")}
          </small>
        )}
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      {actions.length ? (
        <Menu label={`${t("common.more")} · ${host.name}`} items={actions} />
      ) : null}
    </div>
  );
}

/** Shared panel presentation accepts only display models and explicit renderers.
 * Main and satellite owners supply different services; no host/navigation/dialog
 * stores, provider activation or native transport are acquired by this view.
 */
export function ForwardingPanelView<H extends Pick<ConnectionPromptHost, "id" | "name">>(
  props: ForwardingPanelViewProps<H>,
) {
  const { hosts, hostsLoading, sessions, rules, error, onOpenHost, onMoveHost, toolbar } = props;
  const { t } = useTranslation();
  return (
    <div className="forwarding-panel">
      <PanelHeader view="forwarding">{toolbar}</PanelHeader>
      <div className="forwarding-panel__content">
        {error && (
          <p className="forwarding-panel__error" role="alert">
            {error}
          </p>
        )}
        {hosts.map((host) => {
          const actions = props.hostActions?.(host) ?? [];
          const own = rules.filter((rule) => rule.hostId === host.id);
          const active = own.filter(
            (rule) => rule.active && sessions.some((s) => s.id === rule.sessionId),
          ).length;
          return (
            <ForwardingHostRow
              key={host.id}
              host={host}
              active={active}
              actions={actions}
              onOpenHost={onOpenHost}
              onMoveHost={onMoveHost}
            />
          );
        })}
        {!hosts.length &&
          (hostsLoading ? (
            <p className="forwarding-panel__loading" role="status">
              {t("common.loading")}
            </p>
          ) : (
            <EmptyState
              icon={<Network size={22} aria-hidden="true" />}
              title={t("forward.noImportedHosts")}
              body={t("forward.noHostsHint")}
            />
          ))}
      </div>
    </div>
  );
}
