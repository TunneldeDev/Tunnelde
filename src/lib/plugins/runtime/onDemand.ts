import type { PluginInfo } from "@/lib/api/types";

/** Editor-only Node plugins have no UI or background contribution to keep resident. */
export function isEditorOnDemandPlugin(plugin: PluginInfo | undefined): boolean {
  return !!(
    plugin &&
    plugin.runtime === "node" &&
    plugin.views.length === 0 &&
    plugin.commands.length > 0 &&
    plugin.commands.every((command) => !!command.editor)
  );
}
