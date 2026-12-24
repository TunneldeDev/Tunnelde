import { AlertTriangle } from "lucide-react";

import { useState } from "react";

import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/form/Button";

import { Field } from "@/components/ui/form/Field";

import { PasswordInput } from "@/components/ui/form/PasswordInput";

import { SwitchRow } from "@/components/ui/form/Switch";

import { copyText } from "@/lib/session/clipboard";

import { Dialog } from "@/components/ui/overlay/Dialog";

import { hostTransferApi, useHostTransfer } from "@/lib/hosts/transfer";

import { presentError } from "@/lib/api/errors";

import { useBackgroundGuard } from "@/lib/session/workspace/viewState";

import { useHosts } from "@/store/hosts/hosts";

import { toast } from "@/store/ui/toasts";

import "@/features/welcome/sshConfigImport.css";

import "./hostTransfer.css";
import { updateSelection } from "./HostTransferDialogs";
import { SearchField } from "@/components/ui/form/SearchField";
import { HOST_SEARCH_FIELDS } from "@/lib/search/definitions";
import { matchesHostQuery, parseHostQuery } from "@/lib/hosts/query";

export function ExportHosts({ ids }: { ids?: string[] }) {
  const { t } = useTranslation();
  const hosts = useHosts((state) => state.hosts).filter((host) => !host.source);
  const [selected, setSelected] = useState(() => new Set(ids ?? hosts.map((host) => host.id)));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [includeCredentials, setIncludeCredentials] = useState(true);
  const [encrypt, setEncrypt] = useState(true);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [confirmingPassword, setConfirmingPassword] = useState(false);
  const close = useHostTransfer((state) => state.close);
  const visible = hosts.filter((host) => matchesHostQuery(host, parseHostQuery(query)));
  const allVisible = visible.length > 0 && visible.every((host) => selected.has(host.id));
  const selectedIds = hosts.filter((host) => selected.has(host.id)).map((host) => host.id);
  useBackgroundGuard(true);
  const exportHosts = () => {
    setBusy(true);
    setError(null);
    void hostTransferApi
      .export(selectedIds, {
        includeCredentials,
        encrypt,
        password: encrypt ? password : null,
      })
      .then((path) => {
        if (path) {
          toast(t("hostTransfer.exported"), "success");
          close();
        }
      })
      .catch((cause) => setError(presentError(cause)))
      .finally(() => setBusy(false));
  };
  if (confirmingPassword)
    return (
      <Dialog
        key="save-password"
        className="host-transfer"
        open
        title={t("hostTransfer.savePasswordTitle")}
        closeLabel={t("common.close")}
        onClose={() => setConfirmingPassword(false)}
        dismissible={!busy}
        width={480}
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmingPassword(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" disabled={busy} onClick={exportHosts}>
              {t("hostTransfer.savedPasswordExport")}
            </Button>
          </>
        }
      >
        <div className="ssh-import" aria-busy={busy}>
          <div className="host-transfer__warning" role="note">
            <AlertTriangle size={18} aria-hidden="true" />
            <p>{t("hostTransfer.generatedPasswordHint")}</p>
          </div>
          <Field label={t("hostTransfer.exportPassword")} htmlFor="hosts-generated-password">
            <PasswordInput
              id="hosts-generated-password"
              value={password}
              readOnly
              revealed={showPassword}
              onRevealedChange={setShowPassword}
              autoComplete="off"
              spellCheck={false}
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
          <Button disabled={busy} onClick={() => copyText(password)}>
            {t("hostTransfer.copyPassword")}
          </Button>
          {error && (
            <p role="alert" className="td-field__error">
              {error}
            </p>
          )}
        </div>
      </Dialog>
    );
  return (
    <Dialog
      key="export-options"
      className="host-transfer"
      open
      title={t("hostTransfer.exportTitle")}
      closeLabel={t("common.close")}
      onClose={close}
      dismissible={!busy}
      width={560}
      footer={
        <>
          <Button
            size="sm"
            variant="ghost"
            className="host-transfer__select-all"
            disabled={busy || !visible.length}
            onClick={() =>
              setSelected((current) =>
                updateSelection(
                  current,
                  visible.map((host) => host.id),
                  !allVisible,
                ),
              )
            }
          >
            {t(allVisible ? "hostTransfer.deselectVisible" : "hostTransfer.selectVisible")}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !selectedIds.length}
            onClick={() => {
              setError(null);
              if (encrypt && generated) {
                setShowPassword(true);
                setConfirmingPassword(true);
                return;
              }
              if (encrypt && !password) {
                setBusy(true);
                void hostTransferApi
                  .generatePassword()
                  .then((value) => {
                    setPassword(value);
                    setGenerated(true);
                    setShowPassword(true);
                    setConfirmingPassword(true);
                  })
                  .catch((cause) => setError(presentError(cause)))
                  .finally(() => setBusy(false));
                return;
              }
              exportHosts();
            }}
          >
            {t("hostTransfer.exportSelected", { count: selectedIds.length })}
          </Button>
        </>
      }
    >
      <div className="ssh-import" aria-busy={busy}>
        <SwitchRow
          label={t("hostTransfer.includeCredentials")}
          hint={
            <>
              {t("hostTransfer.exportHint")} {t("hostTransfer.portabilityHint")}
            </>
          }
          checked={includeCredentials}
          disabled={busy}
          onChange={(value) => {
            setIncludeCredentials(value);
            if (value) setEncrypt(true);
          }}
        />
        <SwitchRow
          label={t("hostTransfer.encrypt")}
          hint={includeCredentials ? t("hostTransfer.encryptionRequiredHint") : undefined}
          checked={encrypt}
          disabled={busy || includeCredentials}
          onChange={setEncrypt}
        />
        {encrypt && (
          <>
            <Field
              label={t("hostTransfer.exportPassword")}
              htmlFor="hosts-export-password"
              hint={t("hostTransfer.passwordHint")}
            >
              <PasswordInput
                id="hosts-export-password"
                revealed={showPassword}
                onRevealedChange={setShowPassword}
                onCopy={password ? () => void copyText(password) : undefined}
                copyLabel={t("hostTransfer.copyPassword")}
                autoComplete="new-password"
                spellCheck={false}
                maxLength={4096}
                disabled={busy}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setGenerated(false);
                }}
              />
            </Field>
          </>
        )}

        <SearchField
          aria-label={t("hostTransfer.search")}
          disabled={busy}
          placeholder={t("hostTransfer.search")}
          fields={HOST_SEARCH_FIELDS}
          value={query}
          onChange={setQuery}
        />
        {!visible.length ? (
          <p className="td-field__hint" role="status">
            {t(hosts.length ? "common.noResults" : "hostTransfer.noSavedHosts")}
          </p>
        ) : (
          <div className="ssh-import__entries">
            {visible.map((host) => (
              <label className="ssh-import__entry" key={host.id}>
                <input
                  type="checkbox"
                  checked={selected.has(host.id)}
                  disabled={busy}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSelected((current) => updateSelection(current, [host.id], checked));
                  }}
                />
                <span className="ssh-import__details">
                  <strong className="ssh-import__alias">{host.name}</strong>
                  <span className="ssh-import__address">
                    {host.username}@{host.host}:{host.port}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="td-field__error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
