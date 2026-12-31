import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/form/Button";
import { useWorkspace } from "@/store/workspace";
import { useForwardingHosts } from "./data/hosts";
import { ForwardingSection } from "./ForwardingSection";
import { Menu } from "@/components/ui/overlay/Menu";
import { forwardingHostActions } from "./hostActions";

export function ForwardingHostPage({ hostId, tabId }: { hostId: string | null; tabId: string }) {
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
      <div className="forwarding-host-page__toolbar">
        <Button
          variant="ghost"
          size="sm"
          leading={<ArrowLeft size={14} />}
          onClick={() => useWorkspace.getState().close(tabId)}
        >
          {t("forward.backToHosts")}
        </Button>
        {host ? <Menu label={t("common.more")} items={forwardingHostActions(host)} /> : null}
      </div>
      {host ? (
        <ForwardingSection host={host} />
      ) : loading ? (
        <p role="status">{t("common.loading")}</p>
      ) : (
        <p role="alert">{t("forward.noImportedHosts")}</p>
      )}
    </main>
  );
}
