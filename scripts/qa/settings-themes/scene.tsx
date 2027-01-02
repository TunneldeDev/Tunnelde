// The browser runner resolves this from main.tsx so the production cascade stays shared.
import "virtual:production-styles";
import "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { Button } from "@/components/ui/form/Button";
import { Switch } from "@/components/ui/form/Switch";
import { RegionColorsView } from "@/features/settings/components/RegionColorsView";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { applyColorPreferences } from "@/lib/prefs/colors";
import { themePatch } from "@/lib/prefs/themes";
import { StatusBar } from "@/components/layout/status/StatusBar";
import { useSettings } from "@/store/preferences/settings";
import { useUpdates } from "@/store/updates";
import type { AppInfo, SettingsPatch, UpdateState } from "@/lib/api/types";

const longThemeName = "超长主题名称用于验证主题卡片在窄面板内正确截断";
const themes = [
  {
    id: "blue-dark",
    name: "Blue Dark",
    appearance: "dark" as const,
    accent: "#0078D4",
    colors: { background: "#1f1f1f", statusBar: "#181818", success: "#40bb85" },
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    appearance: "dark" as const,
    accent: "#cba6f7",
    colors: { background: "#1e1e2e", sidebar: "#181825", editor: "#1e1e2e" },
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    appearance: "light" as const,
    accent: "#8839ef",
    colors: { background: "#eff1f5", sidebar: "#e6e9ef", editor: "#eff1f5" },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    appearance: "dark" as const,
    accent: "#7aa2f7",
    colors: { background: "#1a1b26", sidebar: "#16161e", editor: "#1a1b26" },
  },
  {
    id: "long-name",
    name: longThemeName,
    appearance: "dark" as const,
    accent: "#84bd95",
    colors: { background: "#14201b", sidebar: "#1c2b23", editor: "#14201b" },
  },
];
const plugin = {
  id: "studio-themes",
  name: "Studio Themes Extension With A Long Catalog Name",
  author: "TunneldeDev",
  enabled: true,
  themes,
};

function apply(patch: SettingsPatch) {
  const settings = { ...useSettings.getState().settings, ...patch };
  const theme = settings.theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  applyColorPreferences(settings, theme);
  useSettings.setState({ settings });
  return Promise.resolve(true);
}

function Scene() {
  const settings = useSettings((state) => state.settings);
  return (
    <main
      className="settings-themes-scene"
      style={{ width: "min(720px, calc(100vw - 32px))", padding: 16, margin: "0 auto" }}
    >
      <RegionColorsView
        settings={settings}
        plugins={[plugin]}
        services={{
          applyTheme: apply,
          changeRegion: (region, color) => {
            const colors = { ...settings.colors };
            if (color) colors[region] = color;
            else delete colors[region];
            void apply({ colors });
          },
        }}
      />
      <Button variant="primary">Apply</Button>
      <Switch label="Preview" checked onChange={() => {}} />
    </main>
  );
}

const root = createRoot(document.getElementById("root")!);
const query = new URLSearchParams(location.search);
useSettings.setState({ settings: { ...createDefaultSettings(), theme: "dark" } });
if (query.has("updates")) {
  if (query.has("custom")) void apply(themePatch(themes[0]!));
  const { settings } = useSettings.getState();
  useSettings.setState({ info: { version: "2.15.0-beta.7" } as AppInfo });
  useUpdates.setState({
    state: {
      channel: settings.updateChannel,
      source: settings.updateSource,
      sourceUrl: settings.updateSourceUrl,
      available: true,
      version: "2.15.0",
    } as UpdateState,
  });
  root.render(
    <div className="app">
      <div className="app__body" style={{ overflow: "auto" }}>
        {query.has("custom") ? <Scene /> : null}
      </div>
      <StatusBar />
    </div>,
  );
} else {
  root.render(<Scene />);
}
