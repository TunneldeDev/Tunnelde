import type { TFunction } from "i18next";

export function securityError(error: unknown, t: TFunction): string {
  const message =
    error && typeof error === "object" && "message" in error
      ? String(error.message)
      : String(error);
  const messages = [
    "invalid",
    "locked",
    "changed",
    "authenticationFailed",
    "invalidCode",
    "retryLater",
    "deviceUnavailable",
    "systemVerificationFailed",
    "inventoryUnavailable",
    "migrationInProgress",
  ] as const;
  const key = messages.find((key) => message === `appSecurity.${key}`);
  return key ? t(`appSecurity.${key}`) : t("appSecurity.failed");
}
