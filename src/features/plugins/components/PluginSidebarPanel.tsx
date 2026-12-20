import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { PanelHeader, useWorkbenchPanel } from "@/components/layout/panels/WorkbenchPanel";
import { Button } from "@/components/ui/form/Button";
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
  const busy = usePlugins((state) => state.busyIds.includes(reference.pluginId));
  const starting = usePlugins((state) => state.startingIds.includes(reference.pluginId));
  const contribution = plugin?.views.find(
    (item) => item.id === reference.viewId && item.location === "sidebar",
  );
  useEffect(() => {
    if (
      visible &&
      plugin &&
      plugin.enabled !== false &&
      contribution &&
      plugin.status !== "running"
    )
      void usePlugins.getState().startForContribution(plugin.id);
  }, [contribution, plugin, visible]);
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
          <p role="status">
            {t(
              plugin.enabled === false
                ? "plugins.disabled"
                : starting
                  ? "plugins.starting"
                  : plugin.status === "failed"
                    ? "plugins.failed"
                    : "plugins.stopped",
            )}
          </p>
          {plugin.error ? <PluginError message={pluginFailure(new Error(plugin.error))} /> : null}
          {plugin.enabled !== false ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void usePlugins.getState().start(plugin.id)}
            >
              {t(
                starting
                  ? "plugins.starting"
                  : plugin.status === "failed"
                    ? "common.retry"
                    : "plugins.start",
              )}
            </Button>
          ) : null}
        </div>
      ) : (
        <PluginViewPage pluginId={plugin.id} viewId={contribution.id} visible={visible} embedded />
      )}
    </section>
  );
}
