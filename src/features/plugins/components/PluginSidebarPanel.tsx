import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { PanelHeader, useWorkbenchPanel } from "@/components/layout/panels/WorkbenchPanel";
import type { PluginSidebarView } from "@/lib/plugins/workspace/sidebars";
import { parsePluginSidebar } from "@/lib/plugins/workspace/sidebars";
import { usePlugins } from "@/store/plugins";
import { PluginViewPage } from "../views/components/PluginViewPage";
import { PluginError } from "../views/components/PluginError";
import { pluginFailure } from "@/lib/plugins/runtime/errors";

export function PluginSidebarPanel({
  view,
  visible = true,
}: {
  view: PluginSidebarView;
  visible?: boolean;
}) {
  const { t } = useTranslation();
  const scope = useWorkbenchPanel();
  const reference = parsePluginSidebar(view)!;
  const plugin = usePlugins((state) => state.items.find((item) => item.id === reference.pluginId));
  const contribution = plugin?.views.find(
    (item) => item.id === reference.viewId && item.location === "sidebar",
  );
  useEffect(() => {
    if (plugin && plugin.enabled !== false && contribution && plugin.status !== "running")
      void usePlugins.getState().start(plugin.id);
  }, [contribution, plugin?.enabled, plugin?.id, plugin?.status]);
  return (
    <section
      className="plugin-sidebar-panel"
      aria-label={scope ? undefined : (contribution?.title ?? reference.viewId)}
    >
      <PanelHeader view={view} />
      {!plugin || !contribution ? (
        <p className="plugins-sidebar__empty">{t("pluginChat.missingView")}</p>
      ) : plugin.status !== "running" ? (
        <div className="plugins-sidebar__empty">
          <p>{t(plugin.enabled === false ? "plugins.disabled" : "common.loading")}</p>
          {plugin.error ? <PluginError message={pluginFailure(new Error(plugin.error))} /> : null}
        </div>
      ) : (
        <PluginViewPage pluginId={plugin.id} viewId={contribution.id} visible={visible} embedded />
      )}
    </section>
  );
}
