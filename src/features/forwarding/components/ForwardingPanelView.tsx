import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Network, Server } from "lucide-react";
import type { ConnectionPromptHost } from "@/features/connect/prompt";
import { PanelHeader } from "@/components/layout/panels/WorkbenchPanel";
import { EmptyState } from "@/components/ui/display/Misc";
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
  toolbar?: ReactNode;
}
/** Shared panel presentation accepts only display models and explicit renderers.
 * Main and satellite owners supply different services; no host/navigation/dialog
 * stores, provider activation or native transport are acquired by this view.
 */
export function ForwardingPanelView<H extends Pick<ConnectionPromptHost, "id" | "name">>(
  props: ForwardingPanelViewProps<H>,
) {
  const { hosts, hostsLoading, sessions, rules, error, onOpenHost, toolbar } = props;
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
          const own = rules.filter((rule) => rule.hostId === host.id);
          const active = own.filter(
            (rule) => rule.active && sessions.some((s) => s.id === rule.sessionId),
          ).length;
          return (
            <div key={host.id} className="forwarding-panel__host">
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
            </div>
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
