import { useId, type ReactNode } from "react";
import { sameSettings as samePreference } from "@/lib/prefs/profiles";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { IconButton } from "@/components/ui/form/Button";
import { Switch } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { ColorPicker } from "@/components/ui/form/ColorPicker";
import type { ColorRegion, Settings, SettingsPatch } from "@/lib/api/types";
import { ACCENT_SWATCHES } from "@/lib/prefs/defaults";
import { previewColors, resolveAccent } from "@/lib/prefs/colors";
import type { ResolvedTheme } from "@/lib/prefs/appearance";
import { cn } from "@/lib/text/format";
import type { SettingDefinition, SettingOption } from "../catalog";
import { ClipboardDirectoryPreference } from "./ClipboardDirectoryPreference";
import { NumericChoice } from "./NumericChoice";
import { NumberPreference } from "../NumberPreference";
import type { SettingsControlState } from "./controlState";

export interface PreferenceRowServices {
  useViewState?: SettingsControlState;
  useBusyGuard?(busy: boolean): void;
  update(patch: SettingsPatch): Promise<boolean>;
  updatesBusy: boolean;
  renderColors(settings: Settings, matches?: readonly ColorRegion[]): ReactNode;
  renderFileIcons(props: {
    value: string;
    descriptionId: string;
    onChange(value: string): void;
  }): ReactNode;
  renderApplicationIcons(props: {
    value: string;
    descriptionId: string;
    onChange(value: string): void;
  }): ReactNode;
}
export function PreferenceRowView({
  definition,
  colorMatches,
  settings,
  defaults,
  onReset,
  resetVersion,
  theme,
  services,
}: {
  definition: SettingDefinition;
  colorMatches?: readonly ColorRegion[];
  settings: Settings;
  defaults: Settings;
  onReset: () => void;
  resetVersion: number;
  theme: ResolvedTheme;
  services: PreferenceRowServices;
}) {
  const { t } = useTranslation();
  const descriptionId = useId();
  const { update, updatesBusy } = services;
  const label = t(definition.label);
  const value = settings[definition.key];
  const defaultValue = defaults[definition.key];
  const modified = !samePreference(value, defaultValue);
  const disabled =
    (definition.dependsOn ? !settings[definition.dependsOn] : false) ||
    (definition.section === "updates" && updatesBusy);
  const setValue = (next: string | number | boolean) =>
    void update({ [definition.key]: next } as SettingsPatch);
  const optionLabel = (option: SettingOption) => (option.literal ? option.label : t(option.label));
  const options =
    definition.key === "monitorWindowMinutes"
      ? definition.options?.filter(
          (option) => Number(option.value) <= settings.monitorHistoryMinutes,
        )
      : definition.options;
  const formatValue = (next: Settings[typeof definition.key]) => {
    if (typeof next === "boolean") return t(next ? "settings.enabled" : "settings.disabled");
    if (definition.kind === "colors") return t("color.themeDefault");
    const option = definition.options?.find((item) => item.value === next);
    if (option) return optionLabel(option);
    if (definition.kind === "accent") {
      const swatch = ACCENT_SWATCHES.find((item) => item.id === next);
      if (swatch) return t(swatch.labelKey);
    }
    return `${next}${definition.unit ? ` ${definition.unit}` : ""}`;
  };
  return (
    <div
      className={cn(
        "settings-row",
        definition.kind === "colors" && "settings-row--colors",
        definition.kind === "clipboardDirectory" && "settings-row--clipboard-directory",
        modified && "is-modified",
        disabled && "is-disabled",
      )}
      data-setting={definition.key}
    >
      <div className="settings-row__text" id={descriptionId}>
        <span className="settings-row__label">
          {label}
          {modified ? (
            <span
              className="settings-row__modified"
              title={t("settings.modified")}
              aria-label={t("settings.modified")}
            />
          ) : null}
        </span>
        {definition.hint ? <span className="settings-row__hint">{t(definition.hint)}</span> : null}
        <span className="settings-row__default">
          {t("settings.defaultValue", { value: formatValue(defaultValue) })}
          {definition.kind === "number"
            ? ` · ${t("settings.valueRange", { min: definition.min, max: definition.max })}`
            : ""}
        </span>
      </div>
      <div
        className="settings-row__control"
        aria-describedby={definition.hint ? descriptionId : undefined}
      >
        {definition.kind === "toggle" ? (
          <Switch
            label={label}
            checked={Boolean(value)}
            disabled={disabled}
            onChange={setValue}
            descriptionId={descriptionId}
          />
        ) : null}
        {definition.kind === "clipboardDirectory" ? (
          <ClipboardDirectoryPreference
            key={resetVersion}
            value={settings.terminalClipboardUploadDirectory}
            label={label}
            descriptionId={descriptionId}
            modified={modified}
            resetVersion={resetVersion}
            onReset={onReset}
            onApply={(terminalClipboardUploadDirectory) =>
              update({ terminalClipboardUploadDirectory })
            }
            useViewState={services.useViewState}
            useBusyGuard={services.useBusyGuard}
          />
        ) : null}
        {definition.customNumeric || definition.numericUnits ? (
          <NumericChoice
            key={resetVersion}
            stateKey={`settings:numericChoice:${definition.key}:${resetVersion}`}
            useViewState={services.useViewState}
            label={label}
            descriptionId={descriptionId}
            value={Number(value)}
            min={definition.customNumeric?.min ?? definition.min!}
            max={definition.customNumeric?.max ?? definition.max!}
            options={definition.options?.map((option) => ({
              value: String(option.value),
              label: optionLabel(option),
            }))}
            units={definition.numericUnits}
            disabled={disabled}
            onChange={setValue}
          />
        ) : null}
        {definition.kind === "number" && !definition.numericUnits ? (
          <NumberPreference
            key={resetVersion}
            stateKey={`settings:number:${definition.key}:${resetVersion}`}
            useViewState={services.useViewState}
            label={label}
            descriptionId={descriptionId}
            value={Number(value)}
            min={definition.min!}
            max={definition.max!}
            step={definition.step}
            unit={definition.unit}
            disabled={disabled}
            onChange={setValue}
          />
        ) : null}
        {definition.kind === "select" && !definition.customNumeric ? (
          <Select
            label={label}
            descriptionId={descriptionId}
            value={String(value)}
            disabled={disabled}
            options={options!.map((option) => ({
              value: String(option.value),
              label: optionLabel(option),
            }))}
            onChange={(next) => setValue(typeof defaultValue === "number" ? Number(next) : next)}
          />
        ) : null}
        {definition.kind === "fileIcons"
          ? services.renderFileIcons({ value: String(value), descriptionId, onChange: setValue })
          : null}
        {definition.kind === "applicationIcons"
          ? services.renderApplicationIcons({
              value: String(value),
              descriptionId,
              onChange: setValue,
            })
          : null}
        {definition.kind === "accent" ? (
          <ColorPicker
            label={label}
            value={String(value)}
            defaultValue={String(defaultValue)}
            presets={ACCENT_SWATCHES.map((preset) => ({
              value: preset.id,
              label: t(preset.labelKey),
              color: resolveAccent(preset.id, theme),
            }))}
            onChange={setValue}
            onPreview={(accent) => previewColors(accent ? { accent } : null)}
          />
        ) : null}
        {definition.kind !== "clipboardDirectory" && !colorMatches ? (
          <IconButton
            className="settings-reset"
            size="sm"
            label={t("settings.restoreOne", { name: label })}
            disabled={!modified || (definition.section === "updates" && updatesBusy)}
            onClick={onReset}
          >
            <RotateCcw size={13} />
          </IconButton>
        ) : null}
      </div>
      {definition.kind === "colors" ? services.renderColors(settings, colorMatches) : null}
    </div>
  );
}
