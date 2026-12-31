import type { PluginLocalization } from "@/lib/extensions/contracts/localization";
import type { ConfigurationSchema } from "@/lib/extensions/contracts/configuration/schema";
import type { HostFieldsSchema } from "@/lib/hosts/fields";
import type { ColorOverrides } from "./baseTypes";

export type PluginStatus = "stopped" | "running" | "failed";

export interface PluginCommand {
  frontend?: boolean;
  /** Offer this command in a saved host's menu; requires hosts.read. */
  hostMenu?: boolean;
  id: string;
  title: string;
  keybindings?: string[];
  macKeybindings?: string[];
  /** Explicit invocation receives a document snapshot. `syntax` is read-only highlighting;
   * `format` returns replacement text and keeps the existing write permission contract. */
  editor?: { extensions: string[]; format?: boolean; syntax?: boolean };
  fileMenu?: {
    sources: ("local" | "remote")[];
    kinds: ("file" | "directory")[];
    extensions?: string[];
  };
}

export interface PluginView {
  /** Defaults to true. Only plugin-contributed views can disable floating. */
  allowFloating?: boolean;
  id: string;
  title: string;
  location?: "sidebar" | "workspace";
  kind?: "chat" | "blocks" | "component" | "sharedMounts";
  icon?: string;
  /** Defaults to Shadow DOM for component views; none is a compatibility opt-out. */
  isolation?: "shadow" | "none";
  /** CSS paths relative to the plugin ui/ directory. */
  styles?: string[];
  provider?:
    | "hostList"
    | "workbench"
    | "fileBrowser"
    | "filePreview"
    | "terminal"
    | "history"
    | "forwarding"
    | "monitor"
    | "backgroundTasks"
    | "processes"
    | "quickAccess"
    | "preferences";
}

export interface PluginEvent {
  pluginId: string;
  generation: number;
  event: string;
  payload: unknown;
}

export interface MarketEntry {
  tags?: string[];
  id: string;
  name: string;
  version: string;
  description: string | null;
  url: string;
  sha256: string;
  author?: string | null;
  readme?: string | null;
  runtime?: "node" | "wasm" | "theme" | "declarative" | "frontend" | null;
  apiVersion?: number | null;
  dependencies?: Array<{ id: string; version: string }>;
  engines?: Record<string, string>;
  sourceId?: string;
}

export interface MarketSource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}
export interface PluginConfig {
  sources: MarketSource[];
  nodePath: string | null;
  nodeSystemAllowed: boolean;
  disabled?: string[];
}
export interface MarketCatalogue {
  source: MarketSource;
  entries: MarketEntry[];
  checkedAt: number;
  stale: boolean;
  error: string | null;
}
export interface PluginDownload {
  taskId: string;
  phase: string;
  received: number;
  total: number | null;
}
export interface NodeRuntimeInfo {
  path: string | null;
  version: string | null;
  source: "explicit" | "environment" | "path" | "registry" | "shell" | "managed" | null;
  compatible: boolean;
  minimumMajor: number;
  issue: string | null;
}

export interface HostDetailsContribution {
  id: string;
  title: string;
  viewId: string;
  kind?: "mounts";
}

export interface PluginInfo {
  hostDetails?: HostDetailsContribution[];
  hostFields?: HostFieldsSchema | null;
  configuration?: ConfigurationSchema | null;
  localization?: PluginLocalization | null;
  tags?: string[];
  id: string;
  name: string;
  version: string;
  apiVersion: number;
  /** Required installed runtime dependencies. Admission v2 rejects older hosts. */
  dependencies?: Array<{ id: string; version: string }>;
  description: string | null;
  commands: PluginCommand[];
  views: PluginView[];
  permissions: string[];
  enabled?: boolean;
  status: PluginStatus;
  error: string | null;
  path: string;
  fingerprint?: string;
  /** Internal process-bound invocation identity. Never persisted or granted by plugins. */
  runtimeId?: string | null;
  runtime?: "node" | "wasm" | "theme" | "declarative" | "frontend";
  frontend?: { entry: string; sdk: string; legacyViewActivation?: boolean } | null;
  frontendAssetBytes?: number;
  themes?: PluginTheme[];
  fileIconThemes?: PluginFileIconTheme[];
  applicationIcons?: PluginApplicationIcon[];
  filePreviews?: PluginFilePreview[];
  mountedFileReveal?: boolean;
  trafficAdapters?: Array<{
    id: string;
    name: string;
    kind: "tun";
    platforms: string[];
    helper: string;
    capabilities: string[];
  }>;
  author?: string | null;
  readme?: string | null;
  engines?: Record<string, string>;
  sourceId?: string | null;
  sourceUrl?: string | null;
}
export interface PluginApplicationIcon {
  id: string;
  name: string;
  renderer?: string;
  window?: string;
  tray?: string;
  macosTemplate?: string;
}
export type FileIconSymbol =
  | "file"
  | "code"
  | "json"
  | "text"
  | "image"
  | "audio"
  | "video"
  | "archive"
  | "pdf"
  | "spreadsheet"
  | "terminal"
  | "settings"
  | "key"
  | "database"
  | "font"
  | "binary"
  | "markdown";

export type FilePreviewRenderer = "image" | "audio" | "video" | "pdf" | "markdown" | "text";
export interface PluginFilePreview {
  id: string;
  name: string;
  renderer: FilePreviewRenderer;
  extensions: string[];
}
export interface FilePreviewInfo {
  id: string;
  size: number;
  renderer: FilePreviewRenderer;
}
export interface PluginFileIcon {
  symbol: FileIconSymbol;
  color?: string;
  label?: string;
}
export interface PluginFileIconTheme {
  id: string;
  name: string;
  icons: Record<string, PluginFileIcon>;
  extensions: Record<string, string>;
  fileNames: Record<string, string>;
  defaultIcon?: string;
}
export interface PluginTheme {
  id: string;
  name: string;
  appearance: "light" | "dark";
  accent?: string;
  colors: ColorOverrides;
}
export interface PluginSecurityState {
  restricted: boolean;
  cliLocked: boolean;
  recoverySuggested: boolean;
  reason: string | null;
  grants: Record<string, string[]>;
}
export interface HistoryEntry {
  id: number;
  hostId: string;
  command: string;
  executedAt: number;
}
export interface EditorCleanup {
  source?: "local" | "remote" | "native" | "diagnostic";
  action?: "query" | "discard" | "finish" | "reload" | "inspect" | "release" | "cancel";
  id: string;
  path: string;
  directory: string;
  address: string;
  updatedAt: number;
  error: string | null;
  running: boolean;
}

export interface KnownHostEntry {
  host: string;
  port: number;
  algorithm: string;
  fingerprint: string;
  updatedAt: number;
}
