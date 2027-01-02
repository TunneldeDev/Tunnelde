import type { ApplicationLocale } from "@/i18n/locales";
import type { FontSelections } from "@/lib/fonts/types";
import type { HostListPreferences } from "@/lib/hosts/columns";
import type { HostSourceReference } from "@/lib/hosts/sources";
import type { ShortcutRules } from "@/lib/keyboard/routing";
import type { NetworkSettings } from "./network";
import type { PerformanceDetails } from "./performance";
export type Language = "system" | ApplicationLocale;
export type ThemeMode = "dark" | "light" | "system";
export type Density = "comfortable" | "compact";
export type Accent = "blue" | "cyan" | "green" | "orange" | "violet";
export type MonoFont = "fira-code" | "jetbrains-mono" | "plex-mono" | "system";
export type TitleBarStyle = "system" | "compact";
export type MotionPreference = "system" | "reduced" | "full";
export type HostActivation = "terminal" | "details" | "edit";
export type TerminalCursorStyle = "block" | "bar" | "underline";
export type TerminalInactiveCursorStyle = TerminalCursorStyle | "outline" | "none";
export type TerminalRightClick = "menu" | "copyPaste" | "paste";
export type TerminalRenderer = "auto" | "dom";
export type FileSortBy = "name" | "size" | "modified";
export type SortDirection = "asc" | "desc";
export type ColorRegion =
  | "background"
  | "activityBar"
  | "sidebar"
  | "titleBar"
  | "tabBar"
  | "editor"
  | "panel"
  | "statusBar"
  | "terminalBackground"
  | "terminalForeground"
  | "terminalCursor"
  | "text"
  | "muted"
  | "faint"
  | "border"
  | "borderStrong"
  | "elevated"
  | "raised"
  | "hover"
  | "active"
  | "info"
  | "success"
  | "warning"
  | "error"
  | "updateAvailable";
export type ColorOverrides = Partial<Record<ColorRegion, string>>;

export type TerminalPaste =
  | { kind: "text"; value: string }
  | { kind: "files" | "partial"; value: string[] }
  | { kind: "limit" | "unsupported" | "unavailable" | "changed" | "busy" | "cancelled" };

export interface Settings {
  hostList: HostListPreferences;
  network: NetworkSettings;
  keyboardShortcuts: Record<string, string[]>;
  shortcutRules: ShortcutRules;
  showShortcutDetails: boolean;
  language: Language;
  settingsNavigationDepth: "1" | "2" | "3" | "full";
  theme: ThemeMode;
  accent: Accent | string;
  colors: ColorOverrides;
  density: Density;
  uiFontSize: number;
  monoFontSize: number;
  monoFont: MonoFont;
  fontSelections: FontSelections;
  sidebarWidth: number;
  rightPanel: boolean;
  rightPanelWidth: number;
  userCss: string;
  autoCheckUpdates: boolean;
  updateChannel: "stable" | "beta";
  updateSource: "github" | "custom";
  updateSourceUrl: string;
  updateCheckInterval: "startup" | "daily" | "weekly";
  skippedVersion: string | null;
  lastUpdateCheck: number | null;
  closeToTray: boolean;
  releaseWebviewInTray: boolean;
  lightweightMode: boolean;
  showDockIconInBackground: boolean;
  titleBarStyle: TitleBarStyle;
  recordTerminalHistory: boolean;
  preloadDirs: boolean;
  preloadCount: number;
  motion: MotionPreference;
  showStatusBar: boolean;
  mountHostDetailsSelection: { pluginId: string; contributionId: string } | null;
  uiProviders: Partial<
    Record<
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
      | "preferences",
      { pluginId: string; viewId: string }
    >
  >;
  restoreWorkspace: boolean;
  disconnectOnPanelClose: boolean;
  hostActivation: HostActivation;
  hostDirectConnect: boolean;
  terminalScrollback: number;
  terminalLineHeight: number;
  terminalCursorStyle: TerminalCursorStyle;
  terminalCursorBlink: boolean;
  terminalInactiveCursorStyle: TerminalInactiveCursorStyle;
  terminalScrollSensitivity: number;
  terminalSmoothScrolling: boolean;
  terminalScrollOnInput: boolean;
  terminalCommandSuggestions: boolean;
  terminalCopyOnSelect: boolean;
  terminalApplicationClipboard: boolean;
  terminalEnhancedClipboard: boolean;
  terminalClipboardUploadDirectory: string;
  terminalRightClick: TerminalRightClick;
  terminalRenderer: TerminalRenderer;
  fileIconTheme: string;
  applicationIcon: string;
  filesShowHidden: boolean;
  filesFoldersFirst: boolean;
  filesSortBy: FileSortBy;
  filesSortDirection: SortDirection;
  transferOptimization: boolean;
  transferLinkPrompt: "beforeCopy" | "duringCopy";
  transferCompression: boolean;
  transferConcurrency: number;
  transferChunkKib: number;
  transferRequests: number;
  transferUploadLimitKib: number;
  transferDownloadLimitKib: number;
  editorWordWrap: boolean;
  editorTabSize: number;
  editorSpellCheck: boolean;
  editorDraftRecovery: boolean;
  monitorIntervalMs: number;
  monitorBackground: boolean;
  monitorMode: "panel" | "keep" | "connection";
  monitorBackgroundIntervalMs: number;
  monitorWindowMinutes: number;
  monitorHistoryMinutes: number;
}

export type SettingsPatch = Partial<Settings>;

export interface SettingsSchema {
  languages: Language[];
  themes: ThemeMode[];
  accents: string[];
  densities: Density[];
}

export interface AppInfo {
  defaultSettings: Settings;
  systemLanguages?: string[];
  name: string;
  version: string;
  tauriVersion: string;
  os: string;
  arch: string;
  debug: boolean;
  dataDir: string;
  logDir: string;
  schema: SettingsSchema;
}

export interface Group {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export type AuthMethod = "password" | "key" | "agent" | "keyboardInteractive";
export interface SerialOptions {
  dataBits: number;
  stopBits: string;
  parity: string;
  flowControl: string;
}
export type HostProtocol = "ssh" | "vnc" | "telnet" | "rdp" | "serial";

export interface Host {
  source?: HostSourceReference;
  id: string;
  groupId: string | null;
  name: string;
  host: string;
  port: number;
  /** Connection client used when opening this saved host. Older native builds omit it. */
  protocol?: HostProtocol;
  username: string;
  authMethod: AuthMethod;
  keyPath: string | null;
  serialDevice?: string | null;
  baudRate?: number | null;
  serialOptions?: SerialOptions | null;
  favorite: boolean;
  color: string | null;
  tags: string[];
  note: string | null;
  sortOrder: number;
  lastUsedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface HostInput {
  name: string;
  groupId?: string | null;
  host: string;
  port?: number;
  protocol?: HostProtocol;
  username?: string;
  authMethod?: AuthMethod;
  keyPath?: string | null;
  serialDevice?: string | null;
  baudRate?: number | null;
  serialOptions?: SerialOptions | null;
  favorite?: boolean;
  color?: string | null;
  tags?: string[];
  note?: string | null;
}

export interface HostsSnapshot {
  groups: Group[];
  hosts: Host[];
}

export type TabKind =
  | "vnc"
  | "sidebar"
  | "knownHosts"
  | "welcome"
  | "host"
  | "settings"
  | "about"
  | "updates"
  | "terminal"
  | "sftp"
  | "editor"
  | "history"
  | "monitor"
  | "processes"
  | "pluginView"
  | "pluginDetail"
  | "forwardingHost"
  | "rdp";

export interface TabRecord {
  id: string;
  kind: TabKind;
  title: string;
  hostId: string | null;
  sortOrder: number;
  pinned: boolean;
  state: string | null;
}

export interface DiskInfo {
  mount: string;
  total: number;
  available: number;
}

export interface SystemStats {
  cpuUsage: number;
  memoryUsed: number;
  memoryTotal: number;
  swapUsed: number;
  swapTotal: number;
  diskUsed: number;
  diskTotal: number;
  uptime: number;
  loadAverage: [number, number, number];
  processCount: number;
  appMemory: number;
  appProcesses: number;
  disks: DiskInfo[];
  sampledAt: number;
}

export type UpdatePhase =
  | "idle"
  | "checking"
  | "upToDate"
  | "available"
  | "downloading"
  | "ready"
  | "unsupported"
  | "error";

export interface UpdateSourceFailure {
  source: "github-api" | "github-public-feed" | "github-release" | "custom-update-source";
  reason: string;
  status: number | null;
  retryAt: number | null;
}

export interface UpdateState {
  phase: UpdatePhase;
  currentVersion: string;
  channel: Settings["updateChannel"];
  source: Settings["updateSource"];
  sourceUrl: string;
  version: string | null;
  notes: string | null;
  publishedAt: number | null;
  progress: number | null;
  contentLength: number | null;
  error: string | null;
  sourceErrors?: UpdateSourceFailure[] | null;
  lastChecked: number | null;
  checkId?: string | null;
  available: boolean;
  rollback?: boolean;
  autoInstall: boolean;
  unsupportedReason: string | null;
  downloadUrl: string | null;
  skipped: boolean;
}

export interface ReleaseNotes {
  version: string;
  notes: string | null;
  publishedAt: number | null;
}

export interface RollbackApproval {
  version: string;
  checkId: string;
}

export interface ReleaseHistory {
  currentVersion: string;
  version: string;
  entries: ReleaseNotes[];
  complete: boolean;
  reason:
    | "updates.historyUnavailable"
    | "updates.historyLimit"
    | "updates.historyMissingTarget"
    | "updates.historyCustom"
    | null;
}

export interface IpcError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export function isIpcError(value: unknown): value is IpcError {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    "message" in value &&
    typeof (value as IpcError).message === "string"
  );
}

export type HostKeyStatus = "known" | "unknown" | "changed";

export interface HostKeyInfo {
  hostId?: string;
  fingerprint: string;
  algorithm: string;
  status: HostKeyStatus;
  knownFingerprint: string | null;
  connectionTimeMs?: number | null;
}

export interface ConnectionQuality {
  attempts: number;
  successful: number;
  samplesMs: (number | null)[];
  medianMs: number | null;
  spreadMs: number | null;
  quality: "fast" | "normal" | "slow" | "unstable" | "unreachable";
  lastError: string | null;
}

export interface InstalledKey {
  publicKey: string;
  keyPath: string;
}

export interface SshSession {
  id: string;
  hostId: string;
  title: string;
  address: string;
  cols: number;
  rows: number;
  connectedAt: number;
  terminal?: boolean;
  purpose?: string | null;
}

export interface SshConnectRequest {
  background?: boolean;
  purpose?: "forwarding" | "monitor";
  jumpCredentials?: Record<string, { password?: string; passphrase?: string }>;
  hostId: string;
  password?: string | null;
  passphrase?: string | null;
  cols?: number;
  rows?: number;
}

export interface SshDataPayload {
  sessionId: string;
  data: string;
  sequence: number;
}

export interface SshClosedPayload {
  sessionId: string;
  reason: string;
}
export interface FileEntry {
  isHidden: boolean;
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified: number | null;
  permissions: number | null;
}

export interface Listing {
  path: string;
  entries: FileEntry[];
}

/** A file panel can show this computer or any connected server. */
export type FsSource = { kind: "local" } | { kind: "remote"; sessionId: string };

export type TransferDirection = "transfer";
export type TransferStatus =
  "running" | "done" | "failed" | "cancelled" | "paused" | "cleanupPending";

export interface TransferEvent {
  pluginId?: string | null;
  phase?: "queued" | "preparing" | "verifying" | "cleaning" | "waitingForChoice";
  id: string;
  direction: TransferDirection;
  name: string;
  transferred: number;
  total: number;
  status: TransferStatus;
  error: string | null;
}
export interface ProcessListener {
  protocol: "tcp" | "udp";
  address: string;
  port: number;
}
export interface RemoteProcess {
  listeners?: ProcessListener[];
  pid: number;
  name: string;
  cpu: number;
  memory: number;
  rss: number;
  /** Recent interval, normalized to total machine capacity (0–100). */
  cpuTotal?: number;
  startedAtTicks?: number;
  uid?: number;
  gid?: number;
  userName?: string;
  groupName?: string;
  parentPid?: number;
  threads?: number;
  state?: string;
  diskReadRate?: number;
  diskWriteRate?: number;
  networkRxRate?: number;
  networkTxRate?: number;
  gpuPercent?: number;
  gpuMemory?: number;
}

export interface RemoteStats {
  details?: PerformanceDetails | null;
  cpuPercent: number | null;
  cpuCount: number;
  memoryUsed: number;
  memoryTotal: number;
  swapUsed: number | null;
  swapTotal: number | null;
  diskUsed: number | null;
  diskTotal: number | null;
  load: [number, number, number] | null;
  uptime: number | null;
  netRxRate: number | null;
  netTxRate: number | null;
  diskReadRate: number | null;
  diskWriteRate: number | null;
  processes: RemoteProcess[];
  sampledAt: number;
}
export type TextEncoding =
  | "utf-8"
  | "utf-16le"
  | "utf-16be"
  | "gb18030"
  | "gbk"
  | "big5"
  | "shift-jis"
  | "euc-jp"
  | "euc-kr"
  | "windows-1252";

export interface TextFile {
  content: string;
  size: number;
  /** Older native builds omit these fields; current reads always provide them. */
  encoding?: TextEncoding;
  bom?: boolean;
}
