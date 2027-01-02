import { useEffect } from "react";
import type { ColorRegion, Settings } from "@/lib/api/types";
import { usePlugins } from "@/store/plugins";
import { useSettings } from "@/store/preferences/settings";
import { RegionColorsView } from "../components/RegionColorsView";

export function RegionColors({
  settings,
  matches,
}: {
  settings: Settings;
  matches?: readonly ColorRegion[];
}) {
  const plugins = usePlugins((state) => state.items);
  const load = usePlugins((state) => state.load);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <RegionColorsView
      settings={settings}
      matches={matches}
      plugins={plugins}
      services={{
        applyTheme: (patch) => useSettings.getState().update(patch),
        changeRegion: (region, value) => {
          const owner = useSettings.getState();
          const colors = { ...owner.settings.colors };
          if (value) colors[region] = value;
          else delete colors[region];
          void owner.update({ colors });
        },
      }}
    />
  );
}
