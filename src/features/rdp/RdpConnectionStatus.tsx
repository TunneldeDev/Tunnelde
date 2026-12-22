import { useTranslation } from "react-i18next";
import type { RdpSessionSnapshot } from "@/lib/api/rdp";

export function RdpConnectionStatus({
  snapshot,
  endpoint,
}: {
  snapshot: RdpSessionSnapshot;
  endpoint: string;
}) {
  const { t } = useTranslation();
  const reconnecting = snapshot.status === "reconnecting";
  if (!reconnecting && snapshot.status !== "connecting") return null;
  return (
    <div className="rdp-placeholder" role="status">
      <span className="rdp-spinner" aria-hidden="true" />
      <strong>{t(reconnecting ? "rdp.status.reconnecting" : "rdp.connecting")}</strong>
      {reconnecting && snapshot.reconnectAttempt ? (
        <span>
          {t("rdp.reconnectProgress", { attempt: snapshot.reconnectAttempt, maximum: 3 })}
        </span>
      ) : null}
      <span>{endpoint}</span>
    </div>
  );
}
