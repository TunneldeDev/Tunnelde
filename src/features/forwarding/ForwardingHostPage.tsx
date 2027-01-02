import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useForwardingHosts } from "./data/hosts";
import { ForwardingSection } from "./ForwardingSection";
import { Menu } from "@/components/ui/overlay/Menu";
import { forwardingHostActions } from "./hostActions";

export function ForwardingHostPage({ hostId }: { hostId: string | null }) {
  const { t } = useTranslation();
  const host = useForwardingHosts((state) => state.hosts.find((item) => item.id === hostId));
  const loading = useForwardingHosts((state) => state.loading && !state.loaded);
  const load = useForwardingHosts((state) => state.load);

  useEffect(() => {
    if (!hostId || host) return;
    void load();
  }, [host, hostId, load]);

  return (
    <main className="page forwarding-host-page">
      {host ? (
        <ForwardingSection
          host={host}
          hostActions={
            <Menu
              label={`${t("common.more")} · ${host.name}`}
              items={forwardingHostActions(host)}
            />
          }
        />
      ) : loading ? (
        <p role="status">{t("common.loading")}</p>
      ) : (
        <p role="alert">{t("forward.noImportedHosts")}</p>
      )}
    </main>
  );
}
