// The browser runner resolves this from main.tsx so the production cascade stays shared.
import "virtual:production-styles";
import "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { Button } from "@/components/ui/form/Button";
import { Switch } from "@/components/ui/form/Switch";
import { RegionColorsView } from "@/features/settings/components/RegionColorsView";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import { StatusBar } from "@/components/layout/status/StatusBar";
import { useSettings } from "@/store/preferences/settings";
import { useUpdates } from "@/store/updates";
import type { AppInfo, UpdateState } from "@/lib/api/types";

const longThemeName = "超长主题名称用于验证主题卡片在窄面板内正确截断";
const themes = [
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

function Scene() {
  return (
    <main
      className="settings-themes-scene"
      style={{ width: "min(720px, calc(100vw - 32px))", padding: 16, margin: "0 auto" }}
    >
      <RegionColorsView
        settings={{ ...createDefaultSettings(), theme: "dark" }}
        plugins={[plugin]}
        services={{ applyTheme: async () => true, changeRegion: () => {} }}
      />
      <Button variant="primary">Apply</Button>
      <Switch label="Preview" checked onChange={() => {}} />
    </main>
  );
}

const root = createRoot(document.getElementById("root")!);
if (new URLSearchParams(location.search).has("updates")) {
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
      <div className="app__body" />
      <StatusBar />
    </div>,
  );
} else {
  root.render(<Scene />);
}
