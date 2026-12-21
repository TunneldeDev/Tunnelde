import { useTranslation } from "react-i18next";
import { Field, Input } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { Segmented } from "@/components/ui/form/Segmented";
import {
  RDP_CUSTOM_HEIGHT_RANGE,
  RDP_CUSTOM_WIDTH_RANGE,
  RDP_RESOLUTIONS,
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

export function RdpDisplaySettings({
  display,
  customWidth,
  customHeight,
  onDisplayChange,
  onCustomWidthChange,
  onCustomHeightChange,
}: Props) {
  const { t } = useTranslation();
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
        <Field label={t("rdp.presetResolution")} htmlFor="rdp-preset-resolution">
          <Select
            id="rdp-preset-resolution"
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
          <Field label={t("rdp.customWidth")} htmlFor="rdp-custom-width">
            <Input
              id="rdp-custom-width"
              type="number"
              inputMode="numeric"
              min={RDP_CUSTOM_WIDTH_RANGE.min}
              max={RDP_CUSTOM_WIDTH_RANGE.max}
              step={1}
              value={customWidth}
              onChange={(event) =>
                onCustomWidthChange(Number(event.target.value.replace(/[^\d]/g, "")) || 0)
              }
            />
          </Field>
          <Field label={t("rdp.customHeight")} htmlFor="rdp-custom-height">
            <Input
              id="rdp-custom-height"
              type="number"
              inputMode="numeric"
              min={RDP_CUSTOM_HEIGHT_RANGE.min}
              max={RDP_CUSTOM_HEIGHT_RANGE.max}
              step={1}
              value={customHeight}
              onChange={(event) =>
                onCustomHeightChange(Number(event.target.value.replace(/[^\d]/g, "")) || 0)
              }
            />
          </Field>
        </div>
      ) : null}
    </fieldset>
  );
}
