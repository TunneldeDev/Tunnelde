import { AlertTriangle } from "lucide-react";

import { useEffect, useMemo, useRef, useState } from "react";

import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/form/Button";

import { Field, Input } from "@/components/ui/form/Field";

import { PasswordInput } from "@/components/ui/form/PasswordInput";

import { Dialog } from "@/components/ui/overlay/Dialog";

import {
  hostTransferApi,
  indexHostPreview,
  useHostTransfer,
  type HostImportPreview,
} from "@/lib/hosts/transfer";

import { presentError } from "@/lib/api/errors";

import { useBackgroundGuard } from "@/lib/session/workspace/viewState";

import { useHosts } from "@/store/hosts/hosts";

import { useSettings } from "@/store/preferences/settings";

import { toast } from "@/store/ui/toasts";

import "@/features/welcome/sshConfigImport.css";

import { ExportHosts } from "./ExportHostsDialog";
import "./hostTransfer.css";

export function updateSelection(current: Set<string>, ids: Iterable<string>, include: boolean) {
  const next = new Set(current);
  for (const id of ids) {
    if (include) next.add(id);
    else next.delete(id);
  }
  return next;
}

export function HostTransferDialogs() {
  const dialog = useHostTransfer((state) => state.dialog);
  if (!dialog) return null;
  return dialog.kind === "import" ? (
    <ImportHosts backup={dialog.backup} />
  ) : (
    <ExportHosts ids={dialog.ids} />
  );
}

function ImportHosts({ backup }: { backup?: HostImportPreview }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState<ReturnType<typeof indexHostPreview> | null>(null);
  const preview = index?.preview;
  const picker = useRef<ReturnType<typeof hostTransferApi.pick> | null>(null);
  const [pickAttempt, setPickAttempt] = useState(0);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [copies, setCopies] = useState(false);
  const [mountPoints, setMountPoints] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lockedToken, setLockedToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [credentialErrors, setCredentialErrors] = useState<string[] | null>(null);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      queueMicrotask(() => {
        if (!alive.current)
          void picker.current
            ?.then((result) => {
              if (result?.token) return hostTransferApi.release(result.token);
            })
            .catch(() => undefined);
      });
    };
  }, []);
  const close = useHostTransfer((state) => state.close);
  useBackgroundGuard(true);
  useEffect(() => {
    let active = true;
    // StrictMode replays the effect; subscribe again, but open only one native picker.
    picker.current ??= backup ? Promise.resolve(backup) : hostTransferApi.pick();
    void picker.current
      .then((result) => {
        if (!active) return;
        if (!result) {
          close();
          return;
        }
        if ("locked" in result) {
          setLockedToken(result.token);
          return;
        }
        setLockedToken(null);
        const next = indexHostPreview(result);
        setIndex(next);
        setChosen(new Set(result.document.roots.filter((id) => !next.blocked.has(id))));
      })
      .catch((cause) => {
        if (active) setError(presentError(cause));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [backup, close, pickAttempt]);
  const chooseFile = () => {
    setBusy(true);
    setError(null);
    const previous = picker.current;
    const next = previous
      ?.then(async (result) => {
        if (result?.token) await hostTransferApi.release(result.token);
      })
      .catch(() => undefined);
    setLockedToken(null);
    setPassword("");
    setIndex(null);
    setChosen(new Set());
    setMountPoints({});
    setCopies(false);
    picker.current = Promise.resolve(next).then(() => hostTransferApi.pick());
    setPickAttempt((attempt) => attempt + 1);
  };
  const selected = useMemo(() => index?.expand(chosen) ?? new Set<string>(), [index, chosen]);
  const eligible = useMemo(
    () => (index ? [...index.entries.keys()].filter((id) => copies || !index.blocked.has(id)) : []),
    [index, copies],
  );
  const clearSelection = chosen.size > 0 && eligible.every((id) => selected.has(id));
  const conflict = !copies && [...chosen].some((id) => index?.blocked.has(id));
  const proxyIds = new Set(
    preview?.document.hosts.filter((host) => selected.has(host.id)).map((host) => host.route.proxy),
  );
  const proxies = preview?.document.proxies.filter((proxy) => proxyIds.has(proxy.id));
  return (
    <Dialog
      className="host-transfer"
      open
      title={t("hostTransfer.importTitle")}
      help={t("hostTransfer.importHint")}
      closeLabel={t("common.close")}
      onClose={close}
      dismissible={!busy}
      width={620}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={busy || credentialErrors !== null}
            onClick={() => {
              setBusy(true);
              setError(null);
              if (!preview) {
                chooseFile();
                return;
              }
              void hostTransferApi
                .preview(preview)
                .then((result) => setIndex(indexHostPreview(result)))
                .catch((cause) => setError(presentError(cause)))
                .finally(() => setBusy(false));
            }}
          >
            {t(preview ? "sshImport.refresh" : "hostTransfer.chooseFile")}
          </Button>
          {preview && credentialErrors === null && (
            <Button disabled={busy} onClick={chooseFile}>
              {t("hostTransfer.chooseFile")}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={busy || !selected.size || conflict || credentialErrors !== null}
            onClick={() => {
              if (!preview) return;
              setBusy(true);
              setError(null);
              void hostTransferApi
                .apply(preview, [...chosen], copies, mountPoints)
                .then(async (result) => {
                  const { hosts, credentialErrors: errors } = result;
                  for (const host of hosts) useHosts.getState().receiveSavedHost(host);
                  await Promise.all([useHosts.getState().load(), useSettings.getState().load()]);
                  if (errors.length) {
                    setCredentialErrors(errors);
                    return;
                  }
                  toast(t("sshImport.imported", { count: hosts.length }), "success");
                  close();
                })
                .catch((cause) => setError(presentError(cause)))
                .finally(() => setBusy(false));
            }}
          >
            {t("sshImport.importSelected", { count: selected.size })}
          </Button>
        </>
      }
    >
      <div className="ssh-import" aria-busy={busy}>
        {preview && (
          <p className="td-field__hint">
            {t(
              preview.hasCredentials
                ? "hostTransfer.includedCredentialsHint"
                : "hostTransfer.credentialsHint",
            )}
          </p>
        )}
        {lockedToken && !preview && (
          <>
            <Field
              label={t("hostTransfer.importPassword")}
              htmlFor="hosts-import-password"
              hint={t("hostTransfer.encryptedFileHint")}
            >
              <PasswordInput
                id="hosts-import-password"
                autoComplete="off"
                maxLength={4096}
                disabled={busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.nativeEvent.isComposing &&
                    password &&
                    !busy
                  ) {
                    event.preventDefault();
                    document.getElementById("hosts-unlock")?.click();
                  }
                }}
              />
            </Field>
            <Button
              id="hosts-unlock"
              variant="primary"
              disabled={busy || !password}
              onClick={() => {
                setBusy(true);
                setError(null);
                void hostTransferApi
                  .unlock(lockedToken, password)
                  .then((result) => {
                    if ("locked" in result) return;
                    setPassword("");
                    setLockedToken(null);
                    const next = indexHostPreview(result);
                    setIndex(next);
                    setChosen(new Set(result.document.roots.filter((id) => !next.blocked.has(id))));
                  })
                  .catch((cause) => setError(presentError(cause)))
                  .finally(() => setBusy(false));
              }}
            >
              {t("hostTransfer.unlock")}
            </Button>
          </>
        )}
        {credentialErrors !== null && (
          <div role="alert">
            <p>{t("hostTransfer.credentialSaveFailed", { names: credentialErrors.join(", ") })}</p>
            <Button
              disabled={busy || !preview?.token}
              onClick={() => {
                if (!preview?.token) return;
                setBusy(true);
                setError(null);
                void hostTransferApi
                  .retryCredentials(preview.token)
                  .then((result) => {
                    if (result.credentialErrors.length)
                      setCredentialErrors(result.credentialErrors);
                    else {
                      toast(t("sshImport.imported", { count: result.hosts.length }), "success");
                      close();
                    }
                  })
                  .catch((cause) => setError(presentError(cause)))
                  .finally(() => setBusy(false));
              }}
            >
              {t("hostTransfer.retryCredentials")}
            </Button>
          </div>
        )}
        {busy && <p role="status">{t("common.loading")}</p>}
        {preview && credentialErrors === null && (
          <>
            <label className="ssh-import__entry">
              <input
                type="checkbox"
                checked={copies}
                disabled={busy}
                onChange={(event) => setCopies(event.target.checked)}
              />
              <span>{t("hostTransfer.copies")}</span>
            </label>
            <Button
              size="sm"
              disabled={busy || (!eligible.length && !chosen.size)}
              onClick={() =>
                setChosen((current) =>
                  clearSelection ? new Set() : updateSelection(current, eligible, true),
                )
              }
            >
              {t(clearSelection ? "hostTransfer.clearSelection" : "hostTransfer.selectEligible")}
            </Button>
            {conflict && (
              <div role="alert" className="host-transfer__warning is-error">
                <AlertTriangle size={18} aria-hidden="true" />
                <p>{t("hostTransfer.conflict")}</p>
              </div>
            )}
            <div className="ssh-import__entries">
              {preview.entries.map((entry) => (
                <label
                  className={`ssh-import__entry${index.blocked.has(entry.id) ? " is-conflict" : ""}`}
                  key={entry.id}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(entry.id)}
                    disabled={busy || (selected.has(entry.id) && !chosen.has(entry.id))}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setChosen((current) => updateSelection(current, [entry.id], checked));
                    }}
                  />
                  <span className="ssh-import__details">
                    <strong className="ssh-import__alias">{entry.name}</strong>
                    <span className="ssh-import__address">{entry.address}</span>
                    {index.blocked.has(entry.id) && (
                      <span className="host-transfer__conflict">
                        <AlertTriangle size={14} aria-hidden="true" />
                        {t(
                          copies
                            ? "hostTransfer.conflictCopyLabel"
                            : entry.conflict
                              ? "hostTransfer.conflictLabel"
                              : "hostTransfer.dependencyConflictLabel",
                        )}
                      </span>
                    )}
                    {entry.dependency && <span>{t("hostTransfer.dependency")}</span>}
                    <span>
                      {t("hostTransfer.ruleCounts", {
                        forwards: entry.forwards,
                        mounts: entry.mounts,
                      })}
                    </span>
                    {!!entry.requires.length && (
                      <span>
                        {t("sshImport.via", {
                          names: entry.requires
                            .map((id) => index.entries.get(id)?.name ?? id)
                            .join(" → "),
                        })}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
            {!!proxies?.length && (
              <p className="td-field__hint">
                {t("hostTransfer.proxies", {
                  names: proxies.map((proxy) => proxy.name).join(", "),
                })}
              </p>
            )}
            {preview.document.mountRules
              .filter((rule) => selected.has(rule.hostId))
              .map((rule) => (
                <label className="ssh-import__details" key={rule.id}>
                  {t("hostTransfer.mountPoint", { name: rule.name })}
                  <Input
                    value={mountPoints[rule.id] ?? rule.mountPoint}
                    disabled={busy}
                    onChange={(event) =>
                      setMountPoints((current) => ({ ...current, [rule.id]: event.target.value }))
                    }
                  />
                </label>
              ))}
          </>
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
