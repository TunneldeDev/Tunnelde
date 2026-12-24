import type { PluginInfo } from "@/lib/api/types";

/** Editor-only Node plugins activate on demand rather than at application launch.
 * Syntax providers remain resident after activation; formatters may be reaped. */
export function isEditorOnDemandPlugin(plugin: PluginInfo | undefined): boolean {
  return !!(
    plugin &&
    plugin.runtime === "node" &&
    plugin.views.length === 0 &&
    plugin.commands.length > 0 &&
    plugin.commands.every((command) => !!command.editor)
  );
}
