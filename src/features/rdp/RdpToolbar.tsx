import { Monitor, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Select } from "@/components/ui/form/Select";
import type { RdpStatus } from "@/lib/api/rdp";
import { RDP_RESOLUTIONS, type RdpDisplay } from "./display";

export function RdpToolbar({
  endpoint,
  status,
  display,
  onDisplayChange,
  onDisconnect,
  onSecureAttention,
}: {
  endpoint: string;
  status: RdpStatus;
  display: RdpDisplay;
  onDisplayChange(value: string): void;
  onDisconnect(): void;
  onSecureAttention(): void;
}) {
  const { t } = useTranslation();
  const connected = status === "connected";
  return (
    <header className="rdp-toolbar">
      <div className="rdp-target">
        <Monitor size={15} aria-hidden="true" />
        <strong>{endpoint}</strong>
        <span className={`rdp-status is-${status}`} aria-hidden="true" />
        <span className="rdp-status-label" role="status" aria-live="polite">
          {t(`rdp.status.${status}`)}
        </span>
      </div>
      {connected || status === "connecting" ? (
        <div className="rdp-toolbar__actions">
          <Select
            label={t("rdp.resolution")}
            value={display}
            options={[
              { value: "window", label: t("rdp.followWindow") },
              ...RDP_RESOLUTIONS.map((value) => ({ value, label: value.replace("x", " × ") })),
            ]}
            onChange={onDisplayChange}
          />
          {connected ? (
            <Button size="sm" variant="secondary" onClick={onSecureAttention}>
              {t("rdp.sendCtrlAltDelete")}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            leading={<Unplug size={13} />}
            onClick={onDisconnect}
          >
            {t(status === "connecting" ? "common.cancel" : "rdp.disconnect")}
          </Button>
        </div>
      ) : null}
    </header>
  );
}
