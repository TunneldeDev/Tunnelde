import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Field } from "@/components/ui/form/Field";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { Button } from "@/components/ui/form/Button";
import {
  emptyProof,
  securityApi,
  useSecurity,
  type CredentialMode,
  type SecurityRequest,
  type SecuritySetup,
} from "./api";
import { ProofFields } from "./ProofFields";
import { SecurityParameters } from "./SecurityParameters";
import { SetupConfirmation } from "./SetupConfirmation";
import { securityError } from "./errors";
import "./security.css";

const useLocalBusyGuard = () => {};
export function SecuritySettings({
  services = securityApi,
  useBusyGuard = useLocalBusyGuard,
}: {
  services?: Pick<typeof securityApi, "request" | "lock">;
  useBusyGuard?: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const status = useSecurity((state) => state.status);
  const [policy, setPolicy] = useState(status?.policy);
  const [proof, setProof] = useState(emptyProof);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [setup, setSetup] = useState<SecuritySetup | null>(null);
  const [target, setTarget] = useState<CredentialMode | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const running = useRef(false);
  const [migrating, setMigrating] = useState(false);
  useBusyGuard(
    busy ||
      !!setup ||
      !!password ||
      !!confirmation ||
      !!proof.password ||
      !!proof.code ||
      !!proof.recovery,
  );
  const [generation, setGeneration] = useState(status?.generation);
  if (status?.generation !== generation) {
    setGeneration(status?.generation);
    setPolicy(status?.policy);
    setProof(emptyProof());
    setPassword("");
    setConfirmation("");
    setSetup(null);
  }
  useEffect(
    () => () => {
      running.current = false;
    },
    [],
  );

  const run = async <T,>(operation: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      return await operation();
    } catch (error) {
      setError(securityError(error, t));
      return undefined;
    } finally {
      setProof(emptyProof());
      setBusy(false);
    }
  };
  const request = async (request: SecurityRequest) => {
    await services.request(request);
    await useSecurity.getState().refresh();
  };
  const prepare = async (request: SecurityRequest) => {
    const next = await run(() => services.request<SecuritySetup>(request));
    if (next && generation === useSecurity.getState().status?.generation) {
      setSetup(next);
      setPassword("");
      setConfirmation("");
    }
  };
  const migrate = async (start: boolean) => {
    setMigrating(true);
    await run(async () => {
      running.current = true;
      try {
        if (start && target) await request({ action: "migrate", target });
        while (running.current) {
          const result = await services.request<{ done: boolean }>({ action: "migrationStep" });
          await useSecurity.getState().refresh();
          if (result.done) break;
        }
      } finally {
        running.current = false;
        setTarget(null);
        setPreview(null);
      }
    });
    setMigrating(false);
  };
  if (!status || !policy) return <div role="status">{t("appSecurity.loading")}</div>;
  return (
    <div className="security-settings">
      {error ? (
        <p role="alert" className="security-error">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="security-notice">
          {notice}
        </p>
      ) : null}
      {status.retiredDevicePending ? (
        <div className="security-actions">
          <span role="status">{t("appSecurity.retiredDevicePending")}</span>
          <Button
            disabled={busy}
            onClick={() => void run(() => request({ action: "retryDeviceCleanup" }))}
          >
            {t("appSecurity.retryDeviceCleanup")}
          </Button>
        </div>
      ) : null}
      {setup ? (
        <SetupConfirmation
          key={setup.id}
          setup={setup}
          busy={busy}
          onConfirm={(code) =>
            void run(async () => {
              await request({ action: "confirm", id: setup.id, code });
              setSetup(null);
            })
          }
          onCancel={() =>
            void run(async () => {
              await request({ action: "cancel" });
              setSetup(null);
            })
          }
        />
      ) : (
        <>
          <fieldset
            id="settings-security-storage"
            className="security-group settings-anchor"
            disabled={busy}
          >
            <legend>{t("appSecurity.storage")}</legend>
            <div role="radiogroup" aria-label={t("appSecurity.mode")} className="security-fields">
              {(["original", "unified"] as const).map((mode) => (
                <label key={mode} className="security-mode">
                  <input
                    type="radio"
                    name="credentialMode"
                    value={mode}
                    checked={(target ?? status.mode) === mode}
                    disabled={status.migrationTarget !== null}
                    onChange={() => {
                      setTarget(mode === status.mode ? null : mode);
                      setPreview(null);
                    }}
                  />
                  <span>
                    <strong>{t(`appSecurity.${mode}`)}</strong>
                    <span>{t(`appSecurity.${mode}Hint`)}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="td-field__hint">{t("appSecurity.migrationHint")}</p>
            {target ? (
              <div className="security-actions">
                <Button
                  onClick={() =>
                    void run(async () => {
                      const result = await services.request<{ count: number }>({
                        action: "preview",
                        target,
                      });
                      setPreview(result.count);
                    })
                  }
                >
                  {t("appSecurity.preview")}
                </Button>
                {preview !== null ? (
                  <>
                    <span>{t("appSecurity.previewCount", { count: preview })}</span>
                    <Button onClick={() => void migrate(true)}>{t("appSecurity.migrate")}</Button>
                  </>
                ) : null}
                <Button
                  variant="ghost"
                  onClick={() => {
                    setTarget(null);
                    setPreview(null);
                  }}
                >
                  {t("common.cancel")}
                </Button>
              </div>
            ) : null}
            {status.migrationTarget ? (
              <div className="security-actions">
                <span role="status">
                  {t("appSecurity.migrationProgress", {
                    pending: status.migrationPending,
                    completed: status.migrationCompleted,
                  })}
                </span>
                <Button onClick={() => void migrate(false)}>
                  {t("appSecurity.resumeMigration")}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => void run(() => request({ action: "cancelMigration" }))}
                >
                  {t("common.cancel")}
                </Button>
              </div>
            ) : null}
            <Button
              variant="ghost"
              onClick={() =>
                void run(async () => {
                  await request({ action: "protectKeys" });
                  setNotice(t("appSecurity.protectKeysDone"));
                })
              }
            >
              {t("appSecurity.protectKeys")}
            </Button>
          </fieldset>
          {migrating ? (
            <Button
              variant="ghost"
              onClick={() => {
                running.current = false;
              }}
            >
              {t("appSecurity.pauseMigration")}
            </Button>
          ) : null}
          <fieldset
            id="settings-security-protection"
            className="security-group settings-anchor"
            disabled={busy || status.migrationTarget !== null}
          >
            <legend>{t("appSecurity.protection")}</legend>
            <p>
              {t(
                status.enabled ? "appSecurity.protectionEnabled" : "appSecurity.protectionDisabled",
              )}
            </p>
            {status.enabled ? (
              <>
                <ProofFields
                  status={status}
                  value={proof}
                  onChange={setProof}
                  recovery={recovering}
                />
                <Button
                  variant="ghost"
                  onClick={() => {
                    setRecovering(!recovering);
                    setProof(emptyProof());
                  }}
                >
                  {t(recovering ? "appSecurity.usePassword" : "appSecurity.useRecovery")}
                </Button>
              </>
            ) : null}
            <SecurityParameters
              section="protection"
              value={policy}
              onChange={setPolicy}
              systemAvailable={status.systemAvailable}
              disabled={busy}
            />
            <div className="security-fields">
              <Field label={t("appSecurity.newPassword")}>
                <PasswordInput
                  aria-label={t("appSecurity.newPassword")}
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
              <Field label={t("appSecurity.repeatPassword")}>
                <PasswordInput
                  aria-label={t("appSecurity.repeatPassword")}
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </Field>
            </div>
            <div className="security-actions">
              <Button
                disabled={!password || password !== confirmation}
                onClick={() => void prepare({ action: "protect", proof, password, policy })}
              >
                {t(status.enabled ? "appSecurity.changePassword" : "appSecurity.enableProtection")}
              </Button>
              {status.enabled && !recovering ? (
                <>
                  <Button
                    variant="ghost"
                    onClick={() => void run(() => request({ action: "policy", proof, policy }))}
                  >
                    {t("appSecurity.savePolicy")}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => void run(() => request({ action: "disable", proof }))}
                  >
                    {t("appSecurity.disableProtection")}
                  </Button>
                  <Button variant="ghost" onClick={() => void run(() => services.lock())}>
                    {t("appSecurity.lockNow")}
                  </Button>
                </>
              ) : null}
            </div>
          </fieldset>
          <fieldset
            id="settings-security-totp"
            className="security-group settings-anchor"
            disabled={busy || !status.enabled || recovering || status.migrationTarget !== null}
          >
            <legend>{t("appSecurity.totp")}</legend>
            {status.enabled ? <p>{t("appSecurity.totpHint")}</p> : null}
            {status.enabled ? (
              <SecurityParameters
                section="totp"
                value={policy}
                onChange={setPolicy}
                systemAvailable={status.systemAvailable}
                disabled={busy || recovering || status.migrationTarget !== null}
              />
            ) : (
              <p className="td-field__hint" role="status">
                {t("appSecurity.totpRequiresProtection")}
              </p>
            )}
            <p>{t(status.totpEnabled ? "appSecurity.totpEnabled" : "appSecurity.totpDisabled")}</p>
            <div className="security-actions">
              <Button
                onClick={() =>
                  void prepare({
                    action: "totp",
                    proof,
                    digits: policy.digits,
                    period: policy.period,
                    count: policy.backupCount,
                  })
                }
              >
                {t(status.totpEnabled ? "appSecurity.rebindTotp" : "appSecurity.enableTotp")}
              </Button>
              {status.totpEnabled ? (
                <>
                  <Button
                    variant="ghost"
                    onClick={() => void run(() => request({ action: "disableTotp", proof }))}
                  >
                    {t("appSecurity.disableTotp")}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      void prepare({ action: "backups", proof, count: policy.backupCount })
                    }
                  >
                    {t("appSecurity.regenerateBackups")}
                  </Button>
                  <span>{t("appSecurity.backupRemaining", { count: status.backupRemaining })}</span>
                </>
              ) : null}
            </div>
          </fieldset>
        </>
      )}
    </div>
  );
}
