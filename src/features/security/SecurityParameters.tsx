import { useTranslation } from "react-i18next";
import { Field } from "@/components/ui/form/Field";
import { SwitchRow } from "@/components/ui/form/Switch";
import { Select } from "@/components/ui/form/Select";
import { NumericChoice } from "@/features/settings/components/NumericChoice";
import { useViewState } from "@/lib/session/workspace/viewState";
import type { SecurityPolicy, UnlockPolicy } from "./api";

export function SecurityParameters({
  value,
  onChange,
  systemAvailable,
  disabled = false,
  section,
}: {
  value: SecurityPolicy;
  onChange(value: SecurityPolicy): void;
  systemAvailable: boolean;
  disabled?: boolean;
  section: "protection" | "totp";
}) {
  const { t } = useTranslation();
  const options = (values: number[], suffix = "") =>
    values.map((value) => ({ value: String(value), label: `${value}${suffix}` }));
  return (
    <div className="security-fields">
      {section === "totp" ? (
        <>
          <Field label={t("appSecurity.digits")}>
            <NumericChoice
              stateKey="security:digits"
              useViewState={useViewState}
              label={t("appSecurity.digits")}
              value={value.digits}
              min={6}
              max={8}
              options={options([6, 8])}
              disabled={disabled}
              onChange={(digits) => onChange({ ...value, digits })}
            />
          </Field>
          <Field label={t("appSecurity.period")}>
            <NumericChoice
              stateKey="security:period"
              useViewState={useViewState}
              label={t("appSecurity.period")}
              value={value.period}
              min={1}
              max={3600}
              options={options([30, 60, 120], ` ${t("appSecurity.seconds")}`)}
              units={[
                { label: t("appSecurity.seconds"), factor: 1 },
                { label: t("appSecurity.minutes"), factor: 60 },
              ]}
              disabled={disabled}
              onChange={(period) => onChange({ ...value, period })}
            />
            <p className="td-field__hint">{t("appSecurity.totpCompatibility")}</p>
          </Field>
          <Field label={t("appSecurity.backupCount")}>
            <NumericChoice
              stateKey="security:backupCount"
              useViewState={useViewState}
              label={t("appSecurity.backupCount")}
              value={value.backupCount}
              min={1}
              max={1000}
              options={options([5, 10, 20])}
              disabled={disabled}
              onChange={(backupCount) => onChange({ ...value, backupCount })}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label={t("appSecurity.unlockPolicy")}>
            <Select
              label={t("appSecurity.unlockPolicy")}
              disabled={disabled}
              value={value.unlock}
              options={[
                "password",
                ...(systemAvailable ? ["either", "both"] : []).concat(
                  !systemAvailable && value.unlock !== "password" ? [value.unlock] : [],
                ),
              ].map((option) => ({
                value: option,
                label: t(`appSecurity.policy.${option as UnlockPolicy}`),
              }))}
              onChange={(unlock) => onChange({ ...value, unlock: unlock as UnlockPolicy })}
            />
            {!systemAvailable ? (
              <p className="td-field__hint">{t("appSecurity.systemUnavailable")}</p>
            ) : null}
          </Field>
          <Field label={t("appSecurity.idle")}>
            <NumericChoice
              stateKey="security:idle"
              useViewState={useViewState}
              label={t("appSecurity.idle")}
              value={value.idleSeconds ?? 0}
              min={1}
              max={31536000}
              options={[
                { value: "0", label: t("appSecurity.never") },
                ...[5, 15, 30, 60].map((minutes) => ({
                  value: String(minutes * 60),
                  label: `${minutes} ${t("appSecurity.minutes")}`,
                })),
              ]}
              units={[
                { label: t("appSecurity.minutes"), factor: 60 },
                { label: t("appSecurity.seconds"), factor: 1 },
                { label: t("appSecurity.hours"), factor: 3600 },
              ]}
              disabled={disabled}
              onChange={(idleSeconds) =>
                onChange({ ...value, idleSeconds: idleSeconds === 0 ? null : idleSeconds })
              }
            />
          </Field>
          {(["lockOnScreen", "lockOnSleep"] as const).map((key) => (
            <SwitchRow
              key={key}
              label={t(`appSecurity.${key}`)}
              checked={value[key]}
              disabled={disabled}
              onChange={(checked) => onChange({ ...value, [key]: checked })}
            />
          ))}
        </>
      )}
    </div>
  );
}
