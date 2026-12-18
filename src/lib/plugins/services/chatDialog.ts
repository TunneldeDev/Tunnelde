import type { ChatExecution, ChatProfilePolicy, PluginChatConfig } from "@/lib/plugins/services/pluginChat";

/** A main-owned chat editor request. The satellite supplies display metadata and
 * the exact command context, but never receives the edited secrets. */
export type PluginChatDialog =
  | {
      kind: "config";
      pluginId: string;
      viewId: string;
      title?: string;
      config?: PluginChatConfig;
      profilePolicy?: ChatProfilePolicy;
      managedTargets: boolean;
      command: string;
      commandInput: Record<string, unknown>;
    }
  | {
      kind: "execution";
      pluginId: string;
      viewId: string;
      targetId: string;
      targetName: string;
      execution?: ChatExecution | null;
      apiAssistant: boolean;
      command: string;
      commandInput: Record<string, unknown>;
    };

export interface PluginChatDialogEvent {
  requestId: string;
  dialog: PluginChatDialog;
}
