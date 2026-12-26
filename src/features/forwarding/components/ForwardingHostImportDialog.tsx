import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { Button } from "@/components/ui/form/Button";
import { hostSubtitle } from "@/lib/text/format";
import type { Host } from "@/lib/api/types";
import { presentError } from "@/lib/api/errors";
import "../forwarding-panel.css";

type ImportableHost = Pick<Host, "id" | "name" | "host" | "port" | "username">;

export function ForwardingHostImportDialog({
  hosts,
  onClose,
  onImport,
}: {
  hosts: readonly ImportableHost[];
  onClose: () => void;
  onImport: (hostIds: readonly string[]) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const selectedIds = hosts.filter((host) => selected.includes(host.id)).map((host) => host.id);
  const allSelected = hosts.length > 0 && selectedIds.length === hosts.length;
  const submit = async () => {
    if (pending.current || !selectedIds.length) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onImport(selectedIds);
      onClose();
    } catch (cause) {
      setError(presentError(cause, { domain: "forwardingHosts", operation: "import" }));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      title={t("forward.importSshHost")}
      closeLabel={t("common.close")}
      onClose={onClose}
      dismissible={!busy}
      width={420}
      footer={
        <>
          <Button
            variant="ghost"
            disabled={busy || !hosts.length}
            onClick={() => setSelected(allSelected ? [] : hosts.map((host) => host.id))}
          >
            {allSelected ? t("hostTransfer.clearSelection") : t("storage.selectAll")}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !selectedIds.length}
            onClick={() => void submit()}
          >
            {busy
              ? t("sshImport.importing")
              : t("forward.importSelected", { count: selectedIds.length })}
          </Button>
        </>
      }
    >
      <p className="forwarding-import__hint">{t("forward.importHint")}</p>
      {hosts.length ? (
        <div className="forwarding-import__list" aria-busy={busy}>
          {hosts.map((host) => (
            <label key={host.id} className="forwarding-import__item">
              <input
                type="checkbox"
                checked={selected.includes(host.id)}
                disabled={busy}
                onChange={(event) =>
                  setSelected((current) =>
                    event.target.checked
                      ? [...current, host.id]
                      : current.filter((id) => id !== host.id),
                  )
                }
              />
              <span className="forwarding-import__identity">
                <strong>{host.name}</strong>
                <span>{hostSubtitle(host.username, host.host, host.port)}</span>
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="forwarding-import__empty">{t("forward.noAvailableHosts")}</p>
      )}
      {error ? (
        <p className="td-field__error" role="alert">
          <AlertCircle size={14} aria-hidden="true" /> {error}
        </p>
      ) : null}
    </Dialog>
  );
}
