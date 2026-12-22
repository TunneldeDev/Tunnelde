import { useTranslation } from "react-i18next";
import { Disclosure } from "@/components/ui/layout/Disclosure";
import { Field } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { SwitchRow } from "@/components/ui/form/Switch";
import { RdpDisplaySettings } from "./RdpDisplaySettings";
import type { RdpDisplay } from "./display";
import type { RdpConnectionOptions } from "./options";

export function RdpAdvancedSettings({
  value,
  onChange,
  display,
  onDisplayChange,
  disabled = false,
}: {
  value: RdpConnectionOptions;
  onChange: (value: RdpConnectionOptions) => void;
  display: RdpDisplay;
  onDisplayChange: (value: RdpDisplay) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const update = <K extends keyof RdpConnectionOptions>(key: K, next: RdpConnectionOptions[K]) =>
    onChange({ ...value, [key]: next });

  return (
    <Disclosure heading={t("rdp.advancedSettings")} summary={t("rdp.advancedHint")}>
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
        <fieldset className="rdp-cursor-mode">
          <legend>{t("rdp.cursorMode")}</legend>
          <div role="radiogroup" aria-label={t("rdp.cursorMode")}>
            {(["remote", "local", "both"] as const).map((mode) => (
              <label key={mode}>
                <input
                  type="radio"
                  name="rdp-cursor-mode"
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
    </Disclosure>
  );
}
