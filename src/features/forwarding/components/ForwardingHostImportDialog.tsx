import { useTranslation } from "react-i18next";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { Button } from "@/components/ui/form/Button";
import { hostSubtitle } from "@/lib/text/format";
import type { Host } from "@/lib/api/types";

type ImportableHost = Pick<Host, "id" | "name" | "host" | "port" | "username">;

export function ForwardingHostImportDialog({
  hosts,
  onClose,
  onImport,
}: {
  hosts: readonly ImportableHost[];
  onClose: () => void;
  onImport: (hostId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      title={t("forward.importSshHost")}
      closeLabel={t("common.close")}
      onClose={onClose}
      width={420}
      footer={
        <Button variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
      }
    >
      <p className="forwarding-import__hint">{t("forward.importHint")}</p>
      {hosts.length ? (
        <div className="forwarding-import__list" role="list">
          {hosts.map((host) => (
            <button
              key={host.id}
              type="button"
              className="forwarding-import__item"
              onClick={() => onImport(host.id)}
            >
              <strong>{host.name}</strong>
              <span>{hostSubtitle(host.username, host.host, host.port)}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="forwarding-import__empty">{t("forward.noAvailableHosts")}</p>
      )}
    </Dialog>
  );
}
