import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field } from "@/components/ui/form/Field";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { Select } from "@/components/ui/form/Select";
import { SwitchRow } from "@/components/ui/form/Switch";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { RdpDisplaySettings } from "./RdpDisplaySettings";
import type { RdpDisplay } from "./display";
import { DEFAULT_RDP_OPTIONS, type RdpConnectionOptions } from "./options";
import { rdpSettingsRequireReconnect } from "./settings";

interface FieldsProps {
  value: RdpConnectionOptions;
  onChange: (value: RdpConnectionOptions) => void;
  display: RdpDisplay;
  onDisplayChange: (value: RdpDisplay) => void;
  disabled?: boolean;
}

export function RdpAdvancedSettings({
  value,
  onChange,
  display,
  onDisplayChange,
  disabled = false,
}: FieldsProps) {
  const { t } = useTranslation();
  const cursorName = useId();
  const update = <K extends keyof RdpConnectionOptions>(key: K, next: RdpConnectionOptions[K]) =>
    onChange({ ...value, [key]: next });

  return (
    <fieldset className="rdp-advanced" disabled={disabled}>
      <RdpDisplaySettings
        display={display}
        customWidth={value.customWidth}
        customHeight={value.customHeight}
        onDisplayChange={onDisplayChange}
        onCustomWidthChange={(next) => update("customWidth", next)}
        onCustomHeightChange={(next) => update("customHeight", next)}
      />
      <div className="form-row">
        <Field label={t("rdp.colorDepth")}>
          <Select
            label={t("rdp.colorDepth")}
            value={String(value.colorDepth)}
            options={[16, 32].map((depth) => ({
              value: String(depth),
              label: t("rdp.bits", { count: depth }),
            }))}
            onChange={(next) => update("colorDepth", next === "16" ? 16 : 32)}
          />
        </Field>
        <Field label={t("rdp.connectionSpeed")}>
          <Select
            label={t("rdp.connectionSpeed")}
            value={value.connectionSpeed}
            options={(["modem", "broadband", "lan"] as const).map((speed) => ({
              value: speed,
              label: t(`rdp.speeds.${speed}`),
            }))}
            onChange={(next) =>
              update("connectionSpeed", next === "modem" || next === "lan" ? next : "broadband")
            }
          />
        </Field>
      </div>
      <SwitchRow
        label={t("rdp.bitmapCache")}
        hint={t("rdp.bitmapCacheHint")}
        checked={value.bitmapCache}
        onChange={(checked) => update("bitmapCache", checked)}
      />
      <SwitchRow
        label={t("rdp.desktopComposition")}
        hint={t("rdp.desktopCompositionHint")}
        checked={value.desktopComposition}
        onChange={(checked) => update("desktopComposition", checked)}
      />
      <h3 className="rdp-devices">{t("rdp.devices")}</h3>
      <SwitchRow
        label={t("rdp.applicationShortcuts")}
        hint={t("rdp.applicationShortcutsHint")}
        checked={value.applicationShortcuts}
        onChange={(checked) => update("applicationShortcuts", checked)}
      />
      <SwitchRow
        label={t("rdp.clipboardSync")}
        hint={t("rdp.clipboardHint")}
        checked={value.clipboardSync}
        onChange={(checked) => update("clipboardSync", checked)}
      />
      <SwitchRow
        label={t("rdp.redirectPrinters")}
        hint={t("rdp.printerHint")}
        checked={value.redirectPrinters}
        onChange={(checked) => update("redirectPrinters", checked)}
      />
      <fieldset className="rdp-cursor-mode">
        <legend>{t("rdp.cursorMode")}</legend>
        <div role="radiogroup" aria-label={t("rdp.cursorMode")}>
          {(["remote", "local", "both"] as const).map((mode) => (
            <label key={mode}>
              <input
                type="radio"
                name={cursorName}
                value={mode}
                checked={value.cursorMode === mode}
                onChange={() => update("cursorMode", mode)}
              />
              <span>{t(`rdp.cursorModes.${mode}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </fieldset>
  );
}

export function RdpAdvancedSettingsDialog(props: SettingsDialogProps) {
  return props.open ? <SettingsDialogContent {...props} /> : null;
}

interface SettingsDialogProps {
  open: boolean;
  connected: boolean;
  needsPassword?: boolean;
  canPersist?: boolean;
  value: RdpConnectionOptions;
  display: RdpDisplay;
  onClose: () => void;
  onSave: (
    options: RdpConnectionOptions,
    display: RdpDisplay,
    reconnect: boolean,
    password?: string,
    persist?: boolean,
  ) => Promise<boolean>;
}

function SettingsDialogContent({
  open,
  connected,
  needsPassword = false,
  canPersist = false,
  value,
  display,
  onClose,
  onSave,
}: SettingsDialogProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(value);
  const [draftDisplay, setDraftDisplay] = useState(display);
  const [confirming, setConfirming] = useState(false);
  const [persist, setPersist] = useState(false);
  const [saving, setSaving] = useState(false);
  const [password, setPassword] = useState("");
  const passwordId = useId();

  const changed = draftDisplay !== display || JSON.stringify(draft) !== JSON.stringify(value);
  const save = async (reconnect: boolean) => {
    if (saving) return;
    setSaving(true);
    try {
      const saved =
        canPersist && persist
          ? await onSave(
              draft,
              draftDisplay,
              reconnect,
              reconnect && needsPassword ? password : undefined,
              true,
            )
          : reconnect && needsPassword
            ? await onSave(draft, draftDisplay, true, password)
            : await onSave(draft, draftDisplay, reconnect);
      if (saved) onClose();
    } finally {
      setPassword("");
      setSaving(false);
    }
  };
  return (
    <Dialog
      open={open}
      title={confirming ? t("rdp.reconnectSettingsTitle") : t("rdp.advancedSettings")}
      closeLabel={t("common.close")}
      onClose={onClose}
      width={520}
      dismissible={!saving}
      footer={
        confirming ? (
          <>
            <Button
              key="save-later"
              autoFocus={!needsPassword && (!canPersist || persist)}
              disabled={saving || (canPersist && !persist)}
              onClick={() => void save(false)}
            >
              {t("rdp.saveForLater")}
            </Button>
            <Button
              variant="primary"
              disabled={saving || (needsPassword && !password)}
              onClick={() => void save(true)}
            >
              {t("rdp.saveAndReconnect")}
            </Button>
          </>
        ) : (
          <>
            <Button disabled={saving} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={saving}
              onClick={() => {
                setDraft(DEFAULT_RDP_OPTIONS);
                setDraftDisplay("window");
              }}
            >
              {t("rdp.restoreDefaults")}
            </Button>
            <Button
              variant="primary"
              disabled={(!changed && !(canPersist && persist)) || saving}
              onClick={() =>
                connected && rdpSettingsRequireReconnect(value, draft)
                  ? setConfirming(true)
                  : void save(false)
              }
            >
              {t("common.save")}
            </Button>
          </>
        )
      }
    >
      {canPersist && (
        <SwitchRow
          rowClassName="rdp-save-defaults"
          label={t("rdp.persist")}
          checked={persist}
          disabled={saving}
          onChange={setPersist}
          hintPresentation="inline"
          hint={t(confirming ? "rdp.persistForLater" : "rdp.sessionOnly")}
        />
      )}
      {confirming && !canPersist ? <p>{t("rdp.reconnectSettingsHint")}</p> : null}
      {confirming && needsPassword ? (
        <Field label={t("connect.password")} htmlFor={passwordId}>
          <PasswordInput
            id={passwordId}
            value={password}
            autoFocus
            autoComplete="off"
            disabled={saving}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
      ) : null}
      {!confirming ? (
        <RdpAdvancedSettings
          disabled={saving}
          value={draft}
          onChange={setDraft}
          display={draftDisplay}
          onDisplayChange={setDraftDisplay}
        />
      ) : null}
    </Dialog>
  );
}
