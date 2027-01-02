import { useTranslation } from "react-i18next";
import { useMemo, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { HostSearch } from "@/components/layout/hosts/HostSearch";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { Button } from "@/components/ui/form/Button";
import { hostSubtitle } from "@/lib/text/format";
import type { Host } from "@/lib/api/types";
import { presentError } from "@/lib/api/errors";
import { HOST_SEARCH_FIELDS } from "@/lib/search/definitions";
import {
  matchesSearch,
  matchesSearchNumberPrefix,
  parseSearchQuery,
  searchFilterPrefix,
  searchText,
} from "@/lib/search/query";
import "./forwarding-host-import.css";

type ImportableHost = Pick<Host, "id" | "name" | "host" | "port" | "username">;

const searchFields = HOST_SEARCH_FIELDS.filter(({ key }) =>
  ["host", "name", "user", "port"].includes(key),
);
const searchHint = searchFields.map(({ key }) => searchFilterPrefix(key)).join(" · ");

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
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set<string>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const filtering = !!query.trim();
  const visible = useMemo(() => {
    if (!filtering) return hosts;
    const parsed = parseSearchQuery(query, searchFields);
    return hosts.filter((host) =>
      matchesSearch(parsed, [host.name, host.host, host.username, host.port].join("\n"), {
        name: (value) => searchText(host.name).includes(value),
        host: (value) => searchText(host.host).includes(value),
        user: host.username,
        port: (value) => matchesSearchNumberPrefix(host.port, value),
      }),
    );
  }, [filtering, hosts, query]);
  const selectedIds = hosts.filter((host) => selected.has(host.id)).map((host) => host.id);
  const allVisibleSelected = visible.length > 0 && visible.every((host) => selected.has(host.id));
  const selectLabel = allVisibleSelected
    ? t(filtering ? "hostTransfer.deselectVisible" : "hostTransfer.clearSelection")
    : t(filtering ? "hostTransfer.selectVisible" : "storage.selectAll");

  const updateSelection = (ids: readonly string[], checked: boolean) => {
    if (pending.current) return;
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };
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
            disabled={busy || !visible.length}
            onClick={() =>
              updateSelection(
                visible.map((host) => host.id),
                !allVisibleSelected,
              )
            }
          >
            {selectLabel}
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
      {hosts.length > 0 && (
        <fieldset className="forwarding-import__search" disabled={busy}>
          <HostSearch
            query={query}
            onChange={(value) => {
              if (!pending.current) setQuery(value);
            }}
            fields={searchFields}
            placeholder={t("sidebar.search")}
            hint={searchHint}
          />
        </fieldset>
      )}
      {visible.length ? (
        <div className="forwarding-import__list" aria-busy={busy}>
          {visible.map((host) => (
            <label key={host.id} className="forwarding-import__item">
              <input
                type="checkbox"
                checked={selected.has(host.id)}
                disabled={busy}
                onChange={(event) => updateSelection([host.id], event.target.checked)}
              />
              <span className="forwarding-import__identity">
                <strong>{host.name}</strong>
                <span>{hostSubtitle(host.username, host.host, host.port)}</span>
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="forwarding-import__empty" role="status">
          {t(hosts.length ? "sidebar.noResults" : "forward.noAvailableHosts")}
        </p>
      )}
      {error ? (
        <p className="td-field__error" role="alert">
          <AlertCircle size={14} aria-hidden="true" /> {error}
        </p>
      ) : null}
    </Dialog>
  );
}
