import { useTranslation } from "react-i18next";
import { Select } from "@/components/ui/form/Select";
import type { PluginInfo } from "@/lib/api/types";
import { installedApplicationIcons } from "@/lib/prefs/applicationIcon";

export function ApplicationIconSettingView({
  value,
  icons: suppliedIcons,
  plugins,
  descriptionId,
  onChange,
}: {
  value: string;
  icons?: readonly { id: string; name: string; pluginName: string }[];
  plugins?: readonly Pick<PluginInfo, "id" | "name" | "enabled" | "applicationIcons">[];
  descriptionId: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const icons = suppliedIcons ?? installedApplicationIcons(plugins ?? []);
  const options = [
    { value: "auto", label: t("applicationIcons.builtIn") },
    ...icons.map((icon) => ({ value: icon.id, label: `${icon.name} · ${icon.pluginName}` })),
  ];
  if (!options.some((option) => option.value === value)) {
    options.push({ value, label: t("applicationIcons.missing", { id: value }) });
  }
  return (
    <Select
      label={t("settings.applicationIcon")}
      descriptionId={descriptionId}
      value={value}
      options={options}
      onChange={onChange}
    />
  );
}
