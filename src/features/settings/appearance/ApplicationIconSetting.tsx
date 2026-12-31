import { useMemo, type ComponentProps } from "react";
import { installedApplicationIcons } from "@/lib/prefs/applicationIcon";
import { usePlugins } from "@/store/plugins";
import { ApplicationIconSettingView } from "../components/ApplicationIconSettingView";

export function ApplicationIconSetting(
  props: Omit<ComponentProps<typeof ApplicationIconSettingView>, "icons">,
) {
  const plugins = usePlugins((state) => state.items);
  const icons = useMemo(() => installedApplicationIcons(plugins), [plugins]);
  return <ApplicationIconSettingView {...props} icons={icons} />;
}
