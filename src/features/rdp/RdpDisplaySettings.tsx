import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Field, Input } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { Segmented } from "@/components/ui/form/Segmented";
import {
  RDP_CUSTOM_HEIGHT_RANGE,
  RDP_CUSTOM_WIDTH_RANGE,
  RDP_RESOLUTIONS,
  isRdpCustomSize,
  isRdpPreset,
  rdpDisplayMode,
  type RdpDisplay,
  type RdpDisplayMode,
} from "./display";

interface Props {
  display: RdpDisplay;
  customWidth: number;
  customHeight: number;
  onDisplayChange: (value: RdpDisplay) => void;
  onCustomWidthChange: (value: number) => void;
  onCustomHeightChange: (value: number) => void;
}

function DimensionInput({
  id,
  label,
  value,
  range,
  step = 1,
  isValid,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  range: { min: number; max: number };
  step?: number;
  isValid: (value: number) => boolean;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const next = Number(draft);
    setDraft(null);
    if (draft.trim() && isValid(next) && next !== value) {
      onChange(next);
    }
  };

  return (
    <Field label={label} htmlFor={id}>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={range.min}
        max={range.max}
        step={step}
        value={draft ?? String(value)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }
        }}
      />
    </Field>
  );
}

export function RdpDisplaySettings({
  display,
  customWidth,
  customHeight,
  onDisplayChange,
  onCustomWidthChange,
  onCustomHeightChange,
}: Props) {
  const { t } = useTranslation();
  const id = useId();
  const presetId = `${id}-preset-resolution`;
  const mode = rdpDisplayMode(display);
  const preset = isRdpPreset(display) ? display : RDP_RESOLUTIONS[0];

  const changeMode = (next: RdpDisplayMode) => {
    if (next === "window") onDisplayChange("window");
    else if (next === "custom") onDisplayChange("custom");
    else onDisplayChange(preset);
  };

  return (
    <fieldset className="rdp-display-settings">
      <legend>{t("rdp.resolution")}</legend>
      <Segmented
        label={t("rdp.resolution")}
        value={mode}
        options={[
          { value: "window", label: t("rdp.followWindow") },
          { value: "preset", label: t("rdp.presetResolution") },
          { value: "custom", label: t("rdp.customResolution") },
        ]}
        onChange={changeMode}
      />
      {mode === "preset" ? (
        <Field label={t("rdp.presetResolution")} htmlFor={presetId}>
          <Select
            id={presetId}
            label={t("rdp.presetResolution")}
            value={preset}
            options={RDP_RESOLUTIONS.map((value) => ({
              value,
              label: value.replace("x", " × "),
            }))}
            onChange={(value) => {
              if (isRdpPreset(value)) onDisplayChange(value);
            }}
          />
        </Field>
      ) : null}
      {mode === "custom" ? (
        <div className="form-row">
          <DimensionInput
            id={`${id}-custom-width`}
            label={t("rdp.customWidth")}
            value={customWidth}
            range={RDP_CUSTOM_WIDTH_RANGE}
            step={2}
            isValid={(next) => isRdpCustomSize(next, customHeight)}
            onChange={onCustomWidthChange}
          />
          <DimensionInput
            id={`${id}-custom-height`}
            label={t("rdp.customHeight")}
            value={customHeight}
            range={RDP_CUSTOM_HEIGHT_RANGE}
            isValid={(next) => isRdpCustomSize(customWidth, next)}
            onChange={onCustomHeightChange}
          />
        </div>
      ) : null}
    </fieldset>
  );
}
