import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Field, Input } from "@/components/ui/form/Field";
import { Button } from "@/components/ui/form/Button";
import type { SecuritySetup } from "./api";

export function SetupConfirmation({
  setup,
  busy,
  onConfirm,
  onCancel,
}: {
  setup: SecuritySetup;
  busy: boolean;
  onConfirm(code: string): void;
  onCancel(): void;
}) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);
  const [code, setCode] = useState("");
  return (
    <section className="security-setup" aria-label={t("appSecurity.saveMaterials")}>
      <h3>{t("appSecurity.saveMaterials")}</h3>
      <p>{t("appSecurity.materialsHint")}</p>
      {setup.recoveryKey ? (
        <Field label={t("appSecurity.recoveryKey")}>
          <Input readOnly value={setup.recoveryKey} aria-label={t("appSecurity.recoveryKey")} />
        </Field>
      ) : null}
      {setup.backupCodes.length ? (
        <Field label={t("appSecurity.backupCodes")}>
          <textarea
            className="td-input td-textarea"
            readOnly
            rows={Math.min(8, setup.backupCodes.length)}
            aria-label={t("appSecurity.backupCodes")}
            value={setup.backupCodes.join("\n")}
          />
        </Field>
      ) : null}
      {setup.secret ? (
        <>
          {setup.qrSvg ? (
            <img
              className="security-qr"
              alt={t("appSecurity.qrCode")}
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qrSvg)}`}
            />
          ) : null}
          <Field label={t("appSecurity.manualSecret")}>
            <Input readOnly aria-label={t("appSecurity.manualSecret")} value={setup.secret} />
          </Field>
          <Field label={t("appSecurity.confirmCode")}>
            <Input
              aria-label={t("appSecurity.confirmCode")}
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
        </>
      ) : null}
      <label className="security-inline">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
        />
        {t("appSecurity.savedMaterials")}
      </label>
      <div className="security-actions">
        <Button
          disabled={busy || !saved || (!!setup.secret && !code)}
          onClick={() => onConfirm(code)}
        >
          {t("appSecurity.confirm")}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </section>
  );
}
