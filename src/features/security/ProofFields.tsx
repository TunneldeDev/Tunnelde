import { useTranslation } from "react-i18next";
import { Field, Input, Switch } from "@/components/ui/form/Field";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import type { Proof, SecurityStatus } from "./api";

export function ProofFields({
  status,
  value,
  onChange,
  recovery = false,
}: {
  status: SecurityStatus;
  value: Proof;
  onChange(value: Proof): void;
  recovery?: boolean;
}) {
  const { t } = useTranslation();
  if (!status.enabled) return null;
  return (
    <div className="security-fields">
      {recovery ? (
        <Field label={t("appSecurity.recoveryKey")}>
          <PasswordInput
            aria-label={t("appSecurity.recoveryKey")}
            value={value.recovery}
            autoComplete="off"
            onChange={(event) => onChange({ ...value, recovery: event.target.value })}
          />
        </Field>
      ) : (
        <>
          {status.policy.unlock === "both" && <p>{t("appSecurity.systemRequired")}</p>}
          {status.policy.unlock === "either" && status.systemAvailable ? (
            <label className="security-inline">
              <span>{t("appSecurity.useSystem")}</span>
              <Switch
                label={t("appSecurity.useSystem")}
                checked={value.system}
                onChange={(system) => onChange({ ...value, system })}
              />
            </label>
          ) : null}
          {status.policy.unlock !== "either" || !value.system ? (
            <Field label={t("appSecurity.currentPassword")}>
              <PasswordInput
                aria-label={t("appSecurity.currentPassword")}
                value={value.password}
                autoComplete="current-password"
                onChange={(event) => onChange({ ...value, password: event.target.value })}
              />
            </Field>
          ) : null}
          {status.totpEnabled ? (
            <Field label={t("appSecurity.verificationCode")}>
              <Input
                aria-label={t("appSecurity.verificationCode")}
                value={value.code}
                autoComplete="one-time-code"
                onChange={(event) => onChange({ ...value, code: event.target.value })}
              />
            </Field>
          ) : null}
        </>
      )}
    </div>
  );
}
