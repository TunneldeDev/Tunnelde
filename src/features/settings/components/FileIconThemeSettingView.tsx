import { useTranslation } from "react-i18next";
import { Select } from "@/components/ui/form/Select";
import type { PluginInfo } from "@/lib/api/types";

type PluginAssetSource = Pick<PluginInfo, "id" | "name" | "enabled" | "fileIconThemes">;

export function FileIconThemeSettingView({
  value,
  themes,
  descriptionId,
  onChange,
}: {
  value: string;
  themes: readonly { id: string; name: string; plugin: string }[];
  descriptionId: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const options = [
    { value: "auto", label: t("fileIcons.automatic") },
    { value: "none", label: t("fileIcons.none") },
    ...themes.map((theme) => ({ value: theme.id, label: `${theme.name} · ${theme.plugin}` })),
  ];
  if (!options.some((option) => option.value === value))
    options.push({ value, label: t("fileIcons.missing", { id: value }) });
  return (
    <Select
      label={t("settings.fileIconTheme")}
      descriptionId={descriptionId}
      value={value}
      options={options}
      onChange={onChange}
    />
  );
}

export function FileIconThemeSettingFromPlugins({
  plugins,
  ...props
}: {
  plugins: readonly PluginAssetSource[];
  value: string;
  descriptionId: string;
  onChange: (value: string) => void;
}) {
  const themes = plugins
    .filter((plugin) => plugin.enabled !== false)
    .flatMap((plugin) =>
      (plugin.fileIconThemes ?? []).map((theme) => ({
        id: `${plugin.id}:${theme.id}`,
        name: theme.name,
        plugin: plugin.name,
      })),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  return <FileIconThemeSettingView {...props} themes={themes} />;
}
