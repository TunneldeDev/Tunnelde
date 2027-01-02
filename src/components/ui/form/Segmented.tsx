import { Minus, Plus } from "lucide-react";
import { useRef, type CSSProperties, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { IconButton } from "@/components/ui/form/Button";
import type { ResolvedTheme } from "@/lib/prefs/appearance";
import { resolveAccent } from "@/lib/prefs/colors";
import { ACCENT_SWATCHES } from "@/lib/prefs/defaults";
import { cn } from "@/lib/text/format";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedProps<T extends string> {
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (value: T) => void;
  label: string;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: SegmentedProps<T>) {
  const composing = useRef(false);
  const tabStop = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      composing.current ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 ||
      event.currentTarget.matches(":disabled")
    )
      return;

    const direction =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!direction) return;
    const nextIndex = (index + direction + options.length) % options.length;
    const next = options[nextIndex];
    if (!next) return;
    event.preventDefault();
    const radios =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[nextIndex]?.focus();
    if (next.value !== value) onChange(next.value);
  };

  return (
    <div
      className="td-segmented"
      role="radiogroup"
      aria-label={label}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onBlur={() => {
        composing.current = false;
      }}
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={index === tabStop ? 0 : -1}
          className={cn("td-segmented__item", option.value === value && "is-active")}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => handleKeyDown(event, index)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

interface StepperProps {
  value: number;
  min: number;
  max: number;
  label: string;
  suffix?: string;
  onChange: (value: number) => void;
}

export function Stepper({ value, min, max, label, suffix, onChange }: StepperProps) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  return (
    <div className="td-stepper" role="group" aria-label={label}>
      <IconButton
        size="sm"
        label="-"
        disabled={value <= min}
        onClick={() => onChange(clamp(value - 1))}
      >
        <Minus size={12} />
      </IconButton>
      <span className="td-stepper__value">
        {value}
        {suffix ? <span className="td-stepper__suffix">{suffix}</span> : null}
      </span>
      <IconButton
        size="sm"
        label="+"
        disabled={value >= max}
        onClick={() => onChange(clamp(value + 1))}
      >
        <Plus size={12} />
      </IconButton>
    </div>
  );
}

interface SwatchPickerProps {
  theme?: ResolvedTheme;
  value: string;
  onChange: (id: string) => void;
}

export function SwatchPicker({ value, onChange, theme = "dark" }: SwatchPickerProps) {
  const { t } = useTranslation();
  return (
    <div className="td-swatches" role="radiogroup" aria-label={t("settings.accent")}>
      {ACCENT_SWATCHES.map((swatch) => (
        <button
          key={swatch.id}
          type="button"
          role="radio"
          aria-checked={value === swatch.id}
          aria-label={t(swatch.labelKey)}
          title={t(swatch.labelKey)}
          className={cn("td-swatch", value === swatch.id && "is-active")}
          style={{ "--td-swatch": resolveAccent(swatch.id, theme) } as CSSProperties}
          onClick={() => onChange(swatch.id)}
        />
      ))}
    </div>
  );
}
