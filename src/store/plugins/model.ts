import type { MarketEntry, PluginInfo } from "@/lib/api/types";
import type { FrontendActivation } from "@/lib/plugins/activation/contracts";
export interface PluginOutput {
  text: string;
  error: boolean;
  title?: string;
}

export interface PluginsStore {
  items: PluginInfo[];
  busy: string | null;
  busyIds: string[];
  startingIds: string[];
  stoppingIds: string[];
  commandingIds: string[];
  reloading: boolean;
  outputs: Record<string, PluginOutput>;
  load: () => Promise<void>;
  refreshActivation: (request?: FrontendActivation) => Promise<void>;
  reload: () => Promise<void>;
  install: (path: string) => Promise<boolean>;
  apply: (info: PluginInfo) => void;
  installMarket: (
    entry: MarketEntry,
    sourceId: string,
    taskId: string,
    update: boolean,
    onError?: (error: unknown) => void,
  ) => Promise<boolean>;
  uninstall: (id: string) => Promise<void>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  start: (id: string) => Promise<void>;
  startOnDemand: (id: string) => Promise<void>;
  canStartAutomatically: (id: string) => boolean;
  startForContribution: (id: string) => Promise<void>;
  startEnabled: () => Promise<void>;
  reconcileRuntime: (id: string) => void;
  resetAutomaticRecovery: () => void;
  stop: (id: string) => Promise<void>;
  run: (id: string, command: string) => Promise<void>;
  execute: (
    id: string,
    command: string,
    input: () => Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  clearOutput: (id: string) => void;
}
