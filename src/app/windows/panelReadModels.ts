import { startSettingsWindowPublication } from "@/features/settings/window/publication";
import { startRdpPublication } from "@/features/rdp/publication";
import { startHostDetailPublication } from "@/features/hosts/detail/publication";
import { startEditorWindowPublication } from "@/features/editor/runtime/editorWindowPublication";
import { startFileWindowPublication } from "@/features/sftp/runtime/fileWindowPublication";
import { startTerminalWindowPublication } from "@/features/terminal/runtime/terminalWindowPublication";
import { pluginListSource } from "@/features/plugins/panel/source";
import type { PluginBrowserData } from "@/features/plugins/panel/model";
import { hostPanelSource } from "@/features/hosts/panel/source";
import type { HostPanelData } from "@/features/hosts/panel/projection";
import { startPreviewWindowPublication } from "@/features/sftp/preview/windowPublication";
import { createForwardingReadSource } from "@/features/forwarding/data/readSource";
import type { ForwardingReadData } from "@/features/forwarding/data/readModel";
import { startPluginPanelAppearance } from "../plugins/pluginPanelAppearance";
import {
  createKnownHostsSource,
  installKnownHostsSource,
  type KnownHostsData,
} from "@/features/settings/knownHosts/source";
import { createOutputSource, installOutputSource } from "@/features/output/source";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { usePlugins } from "@/store/plugins";
import type { OutputPanelData } from "@/lib/panels/models/outputModel";
import { useTaskProjection } from "@/lib/panels/models/taskProjection";
import type { TaskViewEntry } from "@/lib/panels/models/taskProjection";
import { connectionPanelModel } from "@/lib/panels/models/connectionModel";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import { useSsh } from "@/store/session/ssh";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import i18n from "@/i18n/i18n";
import type { Settings } from "@/lib/api/types";

// Explicit projection, not a whole settings/hosts dump. Never transport proxy
// profiles, credentials, filesystem stores or unrelated resource state.
const appearanceKeys = [
  "theme",
  "accent",
  "colors",
  "density",
  "uiFontSize",
  "monoFontSize",
  "monoFont",
  "fontSelections",
  "userCss",
  "motion",
  "titleBarStyle",
] as const;
export type WindowAppearance = Pick<Settings, (typeof appearanceKeys)[number]>;
export interface WindowModelAppearance {
  appearance: WindowAppearance;
  language: string;
  platform: string;
}
export interface PluginsWindowModel extends WindowModelAppearance {
  plugins: PluginBrowserData;
}
export interface HostsWindowModel extends WindowModelAppearance {
  hosts: HostPanelData;
}
export interface TaskWindowModel extends WindowModelAppearance {
  tasks: readonly TaskViewEntry[];
}
export interface KnownHostsWindowModel extends WindowModelAppearance {
  knownHosts: KnownHostsData;
}
export interface OutputWindowModel extends WindowModelAppearance {
  output: OutputPanelData;
}
export interface ForwardingWindowModel extends WindowModelAppearance {
  forwarding: ForwardingReadData;
}
export interface ConnectionWindowModel extends WindowModelAppearance {
  connection: ReturnType<typeof connectionPanelModel>;
}
export function startPanelReadModels(client: PanelWindowClient, failure: (error: unknown) => void) {
  let disposed = false;
  const knownHosts = createKnownHostsSource();
  const uninstallKnownHosts = installKnownHostsSource(knownHosts);
  let stopRemoteKnownHosts: (() => void) | undefined;
  const remoteKnownHosts = () => {
    const snapshot = usePanelWindows.getState().snapshot;
    const needed =
      snapshot.panels.some((p) => p.panelId === "knownHosts" && p.windowId !== "main") ||
      snapshot.transfers.some(({ offer }) => offer.lease.panelId === "knownHosts");
    if (needed && !stopRemoteKnownHosts) stopRemoteKnownHosts = knownHosts.retain();
    else if (!needed && stopRemoteKnownHosts) {
      stopRemoteKnownHosts();
      stopRemoteKnownHosts = undefined;
    }
  };
  const output = createOutputSource();
  const uninstallOutput = installOutputSource(output);
  let stopRemoteOutput: (() => void) | undefined;
  const remoteOutput = () => {
    const snapshot = usePanelWindows.getState().snapshot;
    const needed =
      snapshot.panels.some((p) => p.panelId === "output" && p.windowId !== "main") ||
      snapshot.transfers.some(({ offer }) => offer.lease.panelId === "output");
    if (needed && !stopRemoteOutput) stopRemoteOutput = output.retain(true);
    else if (!needed && stopRemoteOutput) {
      stopRemoteOutput();
      stopRemoteOutput = undefined;
    }
  };
  const forwarding = createForwardingReadSource();
  let stopRemoteForwarding: (() => void) | undefined;
  const remoteForwarding = () => {
    const snapshot = usePanelWindows.getState().snapshot;
    const needed =
      snapshot.panels.some((p) => p.panelId === "forwarding" && p.windowId !== "main") ||
      snapshot.transfers.some(({ offer }) => offer.lease.panelId === "forwarding");
    if (needed && !stopRemoteForwarding) stopRemoteForwarding = forwarding.retain();
    else if (!needed && stopRemoteForwarding) {
      stopRemoteForwarding();
      stopRemoteForwarding = undefined;
    }
  };
  const publishers = new Map<
    string,
    { publisher?: string; revision: number; running: boolean; queued: boolean }
  >();
  const appearance = (): WindowModelAppearance => {
    const settings = useSettings.getState().settings;
    return {
      platform: useSettings.getState().info?.os ?? "",
      language: i18n.resolvedLanguage ?? i18n.language,
      appearance: Object.fromEntries(
        appearanceKeys.map((key) => [key, settings[key]]),
      ) as WindowAppearance,
    };
  };
  const preview = startPreviewWindowPublication(client, appearance, failure);
  const terminals = startTerminalWindowPublication(client, appearance, failure);
  const hostDetails = startHostDetailPublication(client, appearance, failure);
  const settings = startSettingsWindowPublication(client, appearance, failure);
  const files = startFileWindowPublication(client, appearance, failure);
  const editors = startEditorWindowPublication(client, appearance, failure);
  const rdp = startRdpPublication(client, appearance, failure);
  const publish = (
    panelId: "plugins" | "hosts" | "connections" | "tasks" | "output" | "knownHosts" | "forwarding",
  ) => {
    if (disposed) return;
    let state = publishers.get(panelId);
    if (!state) {
      state = { revision: 0, running: false, queued: false };
      publishers.set(panelId, state);
    }
    const current = state;
    current.queued = true;
    if (current.running) return;
    current.running = true;
    void (async () => {
      try {
        current.publisher ??= await client.control<string>({ action: "beginModel", panelId });
        while (current.queued && !disposed) {
          current.queued = false;
          const model =
            panelId === "plugins"
              ? { ...appearance(), plugins: pluginListSource.snapshot() }
              : panelId === "hosts"
                ? { ...appearance(), hosts: hostPanelSource.snapshot() }
                : panelId === "forwarding"
                  ? { ...appearance(), forwarding: forwarding.snapshot() }
                  : panelId === "knownHosts"
                    ? { ...appearance(), knownHosts: knownHosts.store.getState() }
                    : panelId === "connections"
                      ? { ...appearance(), connection: connectionPanelModel() }
                      : panelId === "tasks"
                        ? { ...appearance(), tasks: useTaskProjection.getState().items }
                        : {
                            ...appearance(),
                            output: {
                              ...output.store.getState(),
                              info: (() => {
                                const info = useSettings.getState().info;
                                return info
                                  ? {
                                      name: info.name,
                                      version: info.version,
                                      os: info.os,
                                      arch: info.arch,
                                      tauriVersion: info.tauriVersion,
                                      debug: info.debug,
                                    }
                                  : null;
                              })(),
                              plugins: usePlugins
                                .getState()
                                .items.map(({ id, name, version, status, error }) => ({
                                  id,
                                  name,
                                  version,
                                  status,
                                  error,
                                })),
                              sessionCount: useSsh.getState().sessions.length,
                            },
                          };
          await client.control({
            action: "publishModel",
            publisher: current.publisher,
            panelId,
            revision: ++current.revision,
            model,
          });
        }
      } catch (error) {
        if (!disposed) failure(error);
      } finally {
        current.running = false;
      }
    })();
  };
  const connections = () => publish("connections"),
    tasks = () => publish("tasks"),
    both = () => {
      publish("plugins");
      publish("hosts");
      preview.refresh();
      terminals.refresh();
      files.refresh();
      hostDetails.refresh();
      settings.refresh();
      editors.refresh();
      rdp.refresh();
      connections();
      tasks();
      publish("output");
      publish("knownHosts");
      publish("forwarding");
    };
  const cleanups = [
    pluginListSource.subscribe(() => publish("plugins")),
    hostPanelSource.subscribe(() => publish("hosts")),
    startPluginPanelAppearance(client, appearance, failure),
    useSsh.subscribe(() => {
      connections();
      publish("output");
      publish("forwarding");
    }),
    useHosts.subscribe(() => {
      connections();
      publish("forwarding");
    }),
    useSettings.subscribe(both),
    useTaskProjection.subscribe(tasks),
    usePlugins.subscribe(() => publish("output")),
    output.store.subscribe(() => publish("output")),
    usePanelWindows.subscribe(remoteOutput),
    usePanelWindows.subscribe(remoteKnownHosts),
    usePanelWindows.subscribe(remoteForwarding),
    forwarding.store.subscribe(() => publish("forwarding")),
    knownHosts.store.subscribe(() => publish("knownHosts")),
  ];
  i18n.on("languageChanged", both);
  remoteOutput();
  remoteKnownHosts();
  remoteForwarding();
  both();
  return () => {
    disposed = true;
    preview.dispose();
    terminals.dispose();
    files.dispose();
    hostDetails.dispose();
    settings.dispose();
    editors.dispose();
    rdp.dispose();
    for (const cleanup of cleanups) cleanup();
    i18n.off("languageChanged", both);
    stopRemoteOutput?.();
    uninstallOutput();
    output.dispose();
    stopRemoteKnownHosts?.();
    uninstallKnownHosts();
    knownHosts.dispose();
    stopRemoteForwarding?.();
    forwarding.dispose();
  };
}
