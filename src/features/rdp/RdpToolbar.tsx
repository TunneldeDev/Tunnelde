import { Maximize2, Minimize2, Monitor, Settings2, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Ref } from "react";
import { Button } from "@/components/ui/form/Button";
import { Select } from "@/components/ui/form/Select";
import type { RdpStatus } from "@/lib/api/rdp";
import { RDP_RESOLUTIONS, type RdpDisplay } from "./display";

export function RdpToolbar({
  endpoint,
  status,
  display,
  customWidth = 1600,
  customHeight = 900,
  onDisplayChange,
  onDisconnect,
  onSecureAttention,
  fullscreen = false,
  onToggleFullscreen,
  ref,
  keyboardHintId,
  onSettings,
  settingsDisabled = false,
}: {
  endpoint: string;
  status: RdpStatus;
  display: RdpDisplay;
  customWidth?: number;
  customHeight?: number;
  onDisplayChange(value: string): void;
  onDisconnect(): void;
  onSecureAttention(): void;
  fullscreen?: boolean;
  onToggleFullscreen?(): void;
  ref?: Ref<HTMLElement>;
  keyboardHintId?: string;
  onSettings?(): void;
  settingsDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const connected = status === "connected";
  const hasSession = connected || status === "connecting" || status === "reconnecting";
  return (
    <header
      ref={ref}
      className="rdp-toolbar"
      role="group"
      aria-label={t("rdp.toolbar")}
      tabIndex={-1}
    >
      <div className="rdp-target">
        <div className="rdp-target__identity">
          <Monitor size={15} aria-hidden="true" />
          <strong>{endpoint}</strong>
          <span className={`rdp-status is-${status}`} aria-hidden="true" />
          <span className="rdp-status-label" role="status" aria-live="polite">
            {t(`rdp.status.${status}`)}
          </span>
        </div>
        {connected ? (
          <span id={keyboardHintId} className="rdp-toolbar__keyboard-hint">
            {t("rdp.keyboardToolbarHint")}
          </span>
        ) : null}
      </div>
      {hasSession || fullscreen || onSettings ? (
        <div className="rdp-toolbar__actions">
          {onSettings ? (
            <RdpSettingsButton disabled={settingsDisabled} onClick={onSettings} />
          ) : null}
          {hasSession && status !== "reconnecting" ? (
            <Select
              label={t("rdp.resolution")}
              value={display}
              options={[
                { value: "window", label: t("rdp.followWindow") },
                {
                  value: "custom",
                  label: `${t("rdp.customResolution")} (${customWidth} × ${customHeight})`,
                },
                ...RDP_RESOLUTIONS.map((value) => ({ value, label: value.replace("x", " × ") })),
              ]}
              onChange={onDisplayChange}
            />
          ) : null}
          {connected ? (
            <Button size="sm" variant="secondary" onClick={onSecureAttention}>
              {t("rdp.sendCtrlAltDelete")}
            </Button>
          ) : null}
          {(connected || fullscreen) && onToggleFullscreen ? (
            <Button
              size="sm"
              variant="secondary"
              leading={fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              onClick={onToggleFullscreen}
            >
              {t(fullscreen ? "rdp.exitFullscreen" : "rdp.fullscreen")}
            </Button>
          ) : null}
          {hasSession ? (
            <Button
              size="sm"
              variant="secondary"
              leading={<Unplug size={13} />}
              onClick={onDisconnect}
            >
              {t(
                status === "connecting" || status === "reconnecting"
                  ? "common.cancel"
                  : "rdp.disconnect",
              )}
            </Button>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}

export function RdpSettingsButton({
  disabled,
  onClick,
}: {
  disabled?: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Button
      size="sm"
      data-replace-preview
      leading={<Settings2 size={13} />}
      disabled={disabled}
      onClick={onClick}
    >
      {t("rdp.advancedSettings")}
    </Button>
  );
}
