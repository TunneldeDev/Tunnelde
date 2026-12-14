import i18n from "@/i18n/i18n";
import { pluginFailure } from "@/lib/plugins/runtime/errors";
import { toast } from "@/store/ui/toasts";
import { usePlugins } from "@/store/plugins";

export function notifyPluginFailure(id: string, error: unknown) {
  const plugin = usePlugins.getState().items.find((item) => item.id === id);
  const name = plugin?.name ?? id;
  toast(i18n.t("pluginErrors.startFailed", { name, error: pluginFailure(error) }), "error", {
    label: i18n.t("pluginErrors.openPlugin"),
    onClick: async () => {
      const { useWorkspace } = await import("@/store/workspace");
      useWorkspace
        .getState()
        .openPluginDetail(plugin?.sourceId ?? "local", id, name, { preview: false });
    },
  });
}
