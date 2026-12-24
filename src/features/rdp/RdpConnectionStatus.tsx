import { Button } from "@/components/ui/form/Button";
import { useTranslation } from "react-i18next";
import type { RdpSessionSnapshot } from "@/lib/api/rdp";

export function RdpConnectionStatus({
  snapshot,
  endpoint,
  preparing = false,
  onCancel,
}: {
  snapshot: RdpSessionSnapshot;
  endpoint: string;
  preparing?: boolean;
  onCancel?(): void;
}) {
  const { t } = useTranslation();
  const reconnecting = snapshot.status === "reconnecting";
  if (!preparing && !reconnecting && snapshot.status !== "connecting") return null;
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
      {preparing && onCancel && <Button onClick={onCancel}>{t("common.cancel")}</Button>}
    </div>
  );
}
