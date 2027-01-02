import { ArrowUpCircle, Check, ChevronRight, RotateCcw } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ColorPicker } from "@/components/ui/form/ColorPicker";
import { IconButton } from "@/components/ui/form/Button";
import type { ColorRegion, Settings, PluginInfo, SettingsPatch } from "@/lib/api/types";
import { COLOR_GROUPS, inheritedColors, previewColors } from "@/lib/prefs/colors";
import { useResolvedTheme } from "@/lib/prefs/useResolvedTheme";
import {
  BUILTIN_THEMES,
  isThemeActive,
  themePatch,
  themeSwatches,
  type ThemeDefinition,
} from "@/lib/prefs/themes";

export interface RegionColorsServices {
  applyTheme(patch: SettingsPatch): Promise<boolean>;
  changeRegion(region: ColorRegion, value: string | null): void;
}
export function RegionColorsView({
  settings,
  plugins,
  matches,
  services,
}: {
  settings: Settings;
  plugins: Pick<PluginInfo, "id" | "name" | "author" | "themes" | "enabled">[];
  matches?: readonly ColorRegion[];
  services: RegionColorsServices;
}) {
  const { t } = useTranslation();
  const theme = useResolvedTheme(settings.theme);
  const { accent, colors } = settings;
  const defaults = useMemo(
    () => inheritedColors(theme, { accent, colors }),
    [theme, accent, colors],
  );
  const installed = plugins.filter((plugin) => plugin.enabled !== false && plugin.themes?.length);
  const active = [
    ...BUILTIN_THEMES.map((preset) => ({ id: preset.id as string, preset })),
    ...installed.flatMap((plugin) =>
      plugin.themes!.map((preset) => ({ id: `${plugin.id}:${preset.id}`, preset })),
    ),
  ].find(({ preset }) => isThemeActive(preset, settings))?.id;
  const customized = !active;
  const choice = (preset: ThemeDefinition, name: string, id: string) => {
    const selected = active === id;
    const swatches = themeSwatches(preset, theme);
    return (
      <button
        type="button"
        key={id}
        className="settings-theme-choice"
        aria-pressed={selected}
        onClick={() => {
          previewColors(null);
          void services.applyTheme(themePatch(preset));
        }}
      >
        <span
          className="settings-theme-preview"
          aria-hidden="true"
          style={{ backgroundColor: swatches[0] }}
        >
          <span style={{ backgroundColor: swatches[1] }} />
          <span style={{ backgroundColor: swatches[2] }}>
            <i style={{ backgroundColor: swatches[3] }} />
            <i />
            <i />
          </span>
        </span>
        <span className="settings-theme-name">
          <bdi title={name}>{name}</bdi>
          {selected ? <Check size={13} aria-hidden="true" /> : null}
        </span>
      </button>
    );
  };
  const change = services.changeRegion;
  const group = (key: keyof typeof COLOR_GROUPS) => {
    const regions = COLOR_GROUPS[key].filter((region) => !matches || matches.includes(region));
    if (!regions.length) return null;
    return (
      <fieldset className="settings-color-group">
        <legend>{t(`themes.${key}`)}</legend>
        {regions.map((region) => {
          const fallback = defaults[region];
          const label = t(`color.region.${region}`);
          const value = settings.colors[region];
          const update = region === "updateAvailable";
          return (
            <div className="settings-color-region" key={region} data-color-region={region}>
              <div>
                {update ? (
                  <span className="settings-color-update">
                    <ArrowUpCircle size={13} strokeWidth={2.5} aria-hidden="true" />
                    {label}
                  </span>
                ) : (
                  <span>{label}</span>
                )}
                {!value ? (
                  <small>{t(update ? "color.followAccent" : "color.themeDefault")}</small>
                ) : null}
              </div>
              <ColorPicker
                label={label}
                value={value ?? fallback}
                defaultValue={fallback}
                onChange={(color) => change(region, color)}
                onReset={() => change(region, null)}
                onPreview={(color) => previewColors(color ? { colors: { [region]: color } } : null)}
              />
              <IconButton
                size="sm"
                label={t("settings.restoreOne", { name: label })}
                disabled={!value}
                onClick={() => change(region, null)}
              >
                <RotateCcw size={13} />
              </IconButton>
            </div>
          );
        })}
      </fieldset>
    );
  };
  return (
    <div className="settings-themes">
      {!matches ? (
        <>
          <div className="settings-theme-choices" role="group" aria-label={t("themes.builtIn")}>
            {BUILTIN_THEMES.map((preset) => choice(preset, t(`themes.${preset.id}`), preset.id))}
          </div>
          {installed.length ? (
            <div className="settings-theme-library">
              {installed.map((plugin) => (
                <div className="settings-theme-source" key={plugin.id}>
                  <p className="settings-theme-source-name">
                    <bdi>{t("themes.pluginSource", { name: plugin.name })}</bdi>
                    {plugin.author ? (
                      <span>
                        <bdi>{plugin.author}</bdi>
                      </span>
                    ) : null}
                  </p>
                  <div className="settings-theme-choices" role="group" aria-label={plugin.name}>
                    {plugin.themes!.map((preset) =>
                      choice(preset, preset.name, `${plugin.id}:${preset.id}`),
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {customized ? <p className="settings-row__hint">{t("themes.customized")}</p> : null}
        </>
      ) : null}
      <details className="settings-color-customize" open={!!matches}>
        <summary>
          <ChevronRight size={13} aria-hidden="true" />
          {t("themes.customize")}
        </summary>
        <div className="settings-colors-grid">
          <div className="settings-color-column">
            {group("workbench")}
            {group("terminal")}
          </div>
          <div className="settings-color-column">
            {group("status")}
            {group("controls")}
          </div>
          {!matches || matches.includes("titleBar") ? (
            <p className="settings-row__hint settings-color-native">{t("color.nativeTitle")}</p>
          ) : null}
        </div>
      </details>
    </div>
  );
}
