import type { FileHistoryEntry } from "@/lib/files/history";
import type { TransferBatch } from "@/lib/api/transfers";
import type {
  FontCatalogue,
  FontImport,
  FontInfo,
  FontReference,
  FontSelections,
} from "@/lib/fonts/types";
import type { HostEdit, HostSaved, ProxyEdit, ProxySaved } from "./credentials";
import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { SearchQuery } from "@/lib/search/query";
import type { DraftSnapshot, EditorDraft } from "@/lib/editor/recovery/contracts";
import type { HostFieldsSnapshot, HostFieldsUpdate } from "@/lib/hosts/fields";
import type { ConnectionRoute, NetworkConnectionQuality } from "./network";
import type { StorageCategory, StorageChange, StorageRestartPlan, StorageStatus } from "./storage";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { nativeEvents } from "@/lib/events/native";
import type { SshConfigPreview, SshConfigImportResult } from "./sshConfig";
import type {
  ApplySettingsProfile,
  PortableSettings,
  SettingsDocument,
  SettingsProfile,
  SettingsProfilesSnapshot,
} from "@/lib/prefs/profiles";
import type {
  ActivationPlan,
  FrontendActivation,
  PackageReview,
  StartPermit,
} from "@/lib/plugins/activation/contracts";

import type {
  AppInfo,
  EditorCleanup,
  Group,
  Host,
  HostInput,
  HostKeyInfo,
  HistoryEntry,
  HostsSnapshot,
  InstalledKey,
  KnownHostEntry,
  Listing,
  RemoteProcess,
  PluginInfo,
  PluginEvent,
  PluginSecurityState,
  PluginConfig,
  MarketSource,
  MarketCatalogue,
  PluginDownload,
  NodeRuntimeInfo,
  RemoteStats,
  RollbackApproval,
  TextFile,
  Settings,
  SshConnectRequest,
  SshDataPayload,
  SshClosedPayload,
  SshSession,
  SettingsPatch,
  SystemStats,
  TabRecord,
  TransferEvent,
  TerminalPaste,
  FilePreviewInfo,
  UpdateState,
  ReleaseHistory,
  ConnectionQuality,
} from "./types";

export const isTauri = (): boolean =>
  typeof window !== "undefined" &&
  "__TAURI_INTERNALS__" in window &&
  !(
    import.meta.env.DEV &&
    import.meta.env.VITE_TUNNELDE_DEBUGGER === "1" &&
    window.__TUNNELDE_DEBUGGER_MOCK__
  );

export interface LogSnapshot {
  diagnostic: string;
  truncated: boolean;
  filename: string | null;
  operations: Array<{ id: number; timestamp: number; action: string; target: string | null }>;
}

export interface OutputCursor {
  filename: string | null;
  offset: number;
  operationId: number;
}
export interface OutputSnapshot {
  diagnostic: string;
  operations: LogSnapshot["operations"];
  cursor: OutputCursor;
  truncated: boolean;
  memory?: string;
  diskUnavailable?: boolean;
  diagnosticError?: boolean;
  operationsError?: boolean;
}

export const api = {
  fontsCatalogue: (refresh = false) => invoke<FontCatalogue>("fonts_catalogue", { refresh }),
  fontsImport: () => invoke<FontImport | null>("fonts_import"),
  fontsFinishImport: (token: string, accepted: boolean, monospaced = false) =>
    invoke<FontInfo | null>("fonts_finish_import", { token, accepted, monospaced }),
  fontsSelect: (target: keyof FontSelections, reference: FontReference | null) =>
    invoke<Settings>("fonts_select", { target, reference }),
  fontsRemove: (id: string) => invoke<void>("fonts_remove", { id }),
  sshConfigPreview: () => invoke<SshConfigPreview>("ssh_config_preview"),
  sshConfigImport: (aliases: string[], revision: string) =>
    invoke<SshConfigImportResult>("ssh_config_import", { aliases, revision }),
  editorDraftsRead: () => invoke<DraftSnapshot>("editor_drafts_read"),
  editorDraftsSave: (revision: string, drafts: EditorDraft[]) =>
    invoke<string>("editor_drafts_save", { revision, drafts }),
  hostFields: (pluginId: string, hostId: string) =>
    invoke<HostFieldsSnapshot>("host_fields_get", { pluginId, hostId }),
  updateHostFields: (pluginId: string, update: HostFieldsUpdate) =>
    invoke<HostFieldsSnapshot>("host_fields_update", { pluginId, update }),
  logsRead: () => invoke<LogSnapshot>("logs_read"),
  logsOutputRead: (cursor: OutputCursor | null) =>
    invoke<OutputSnapshot>("logs_output_read", { cursor }),
  appRestart: () => invoke<void>("app_restart"),
  storageRestartPending: () => invoke<boolean>("storage_restart_pending"),
  storageRestartPlan: () => invoke<StorageRestartPlan | null>("storage_restart_plan"),
  storageStatus: () => invoke<StorageStatus>("storage_status"),
  storageSchedule: (changes: StorageChange[]) =>
    invoke<StorageStatus>("storage_schedule", { changes }),
  storageCancel: () => invoke<StorageStatus>("storage_cancel"),
  storageOpen: (category: StorageCategory) => invoke<void>("storage_open", { category }),
  storagePick: () => invoke<string | null>("storage_pick"),
  filePreviewOpen: (id: string, providerId: string, path: string, sessionId: string | null) =>
    invoke<FilePreviewInfo>("file_preview_open", { id, providerId, path, sessionId }),
  filePreviewClose: (id: string) => invoke<void>("file_preview_close", { id }),
  mainWindowReady: () => invoke<void>("main_window_ready"),
  panelWindowDiagnostics: () => invoke<unknown>("panel_window_diagnostics"),
  mainWindowSnapshot: () => invoke<string | null>("main_window_snapshot"),
  mainWindowSuspend: (token: number, snapshot: string | null) =>
    invoke<boolean>("main_window_suspend", { token, snapshot }),
  connectionRoute: (hostId: string) => invoke<ConnectionRoute>("connection_route_get", { hostId }),
  saveConnectionRoute: (hostId: string, route: ConnectionRoute) =>
    invoke<void>("connection_route_save", { hostId, route }),
  saveProxyProfile: ({ profile, credential }: ProxyEdit) =>
    invoke<ProxySaved>("proxy_profile_save", { profile, credential }),
  testProxy: (proxy: string, host: string, port: number) =>
    invoke<void>("proxy_test", { proxy, host, port }),
  testProxyQuality: (proxy: string, host: string, port: number) =>
    invoke<NetworkConnectionQuality>("proxy_test_quality", { proxy, host, port }),
  appInfo: () => invoke<AppInfo>("app_info"),
  applicationIcon: () => invoke<string | null>("application_icon_get"),
  pluginApplicationIcon: (pluginId: string, iconId: string) =>
    invoke<string>("plugin_application_icon", { pluginId, iconId }),
  clipboardReadText: () => invoke<string>("clipboard_read_text"),
  clipboardPasteTerminal: (sessionId: string) =>
    invoke<TerminalPaste>("clipboard_paste_terminal", { sessionId }),
  clipboardWriteText: (text: string) => invoke<void>("clipboard_write_text", { text }),
  windowHabits: () =>
    invoke<{ name: string; current: unknown; saved: unknown }[]>("habits_windows"),
  habits: () => invoke<Record<string, string> | null>("habits_get"),
  saveHabits: (values: Record<string, string>) => invoke<void>("habits_save", { values }),
  resetWindowHabits: () => invoke<void>("habits_reset_windows"),
  settings: () => invoke<Settings>("settings_get"),
  updateSettings: (patch: SettingsPatch, expected?: Record<string, unknown>) =>
    invoke<Settings>("settings_update", { patch, ...(expected === undefined ? {} : { expected }) }),
  resetSettings: () => invoke<Settings>("settings_reset"),
  settingsProfiles: () => invoke<SettingsProfile[]>("settings_profiles_list"),
  settingsProfilesSnapshot: () => invoke<SettingsProfilesSnapshot>("settings_profiles_snapshot"),
  applySettingsProfile: (request: ApplySettingsProfile) =>
    invoke<Settings>("settings_profile_apply", { request }),
  saveSettingsProfile: (id: string | null, name: string, settings: PortableSettings) =>
    invoke<SettingsProfile[]>("settings_profile_save", { id, name, settings }),
  deleteSettingsProfile: (id: string) =>
    invoke<SettingsProfile[]>("settings_profile_delete", { id }),
  importSettingsFile: () => invoke<SettingsDocument | null>("settings_file_import"),
  exportSettingsFile: (name: string, settings: PortableSettings) =>
    invoke<string | null>("settings_file_export", { name, settings }),
  setLocale: (locale: string) => invoke<void>("set_locale", { locale }),

  hostsSnapshot: () => invoke<HostsSnapshot>("hosts_snapshot"),
  forwardingHostsList: () => invoke<Host[]>("forwarding_hosts_list"),
  forwardingHostsSnapshot: () => invoke<HostsSnapshot>("forwarding_hosts_snapshot"),
  forwardingHostsReorder: (ids: string[]) => invoke<void>("forwarding_hosts_reorder", { ids }),
  forwardingHostImport: (hostId: string) => invoke<Host>("forwarding_host_import", { hostId }),
  forwardingHostDelete: (id: string) => invoke<void>("forwarding_host_delete", { id }),
  forwardingHostMove: (id: string, groupId: string | null, favorite: boolean, ids: string[]) =>
    invoke<void>("forwarding_host_move", { id, groupId, favorite, ids }),
  forwardingHostFavorite: (id: string, favorite: boolean) =>
    invoke<void>("forwarding_host_favorite", { id, favorite }),
  forwardingHostGroupCreate: (input: { name: string; parentId: string | null }) =>
    invoke<Group>("forwarding_host_group_create", { input }),
  forwardingHostGroupUpdate: (id: string, input: { name: string; parentId: string | null }) =>
    invoke<Group>("forwarding_host_group_update", { id, input }),
  forwardingHostGroupDelete: (id: string) => invoke<void>("forwarding_host_group_delete", { id }),
  forwardingHostGroupsReorder: (ids: string[]) =>
    invoke<void>("forwarding_host_groups_reorder", { ids }),
  createHost: (input: HostInput) => invoke<Host>("host_create", { input }),
  updateHost: (id: string, input: HostInput) => invoke<Host>("host_update", { id, input }),
  deleteHost: (id: string) => invoke<void>("host_delete", { id }),
  markHostUsed: (id: string) => invoke<void>("host_mark_used", { id }),
  hostsReorder: (ids: string[]) => invoke<void>("hosts_reorder", { ids }),
  groupsReorder: (ids: string[]) => invoke<void>("groups_reorder", { ids }),

  createGroup: (input: { name: string; parentId?: string | null }) =>
    invoke<Group>("group_create", { input }),
  updateGroup: (id: string, input: { name: string; parentId?: string | null }) =>
    invoke<Group>("group_update", { id, input }),
  deleteGroup: (id: string) => invoke<void>("group_delete", { id }),

  tabs: () => invoke<TabRecord[]>("tabs_snapshot"),
  saveTabs: (tabs: TabRecord[]) => invoke<void>("tabs_save", { tabs }),

  systemStats: () => invoke<SystemStats>("system_stats"),

  updateState: () => invoke<UpdateState>("update_state"),
  checkUpdates: (force = true) => invoke<UpdateState>("update_check", { force }),
  installUpdate: (rollback?: RollbackApproval) =>
    invoke<UpdateState>("update_install", { rollback }),
  releaseHistory: () => invoke<ReleaseHistory>("release_history"),
  updateHistory: (version: string) => invoke<ReleaseHistory>("update_history", { version }),
  openReleasePage: () => invoke<void>("open_release_page"),

  openDataDir: () => invoke<void>("app_open_data_dir"),
  openLogDir: () => invoke<void>("open_log_dir"),
  openLatestLog: () => invoke<void>("open_latest_log"),
  revealLocalPath: (path: string) => invoke<void>("reveal_local_path", { path }),
  openLocalPath: (path: string) => invoke<void>("open_local_path", { path }),
  openExternal: (url: string) => invoke<void>("open_external", { url }),

  sshProbe: (hostId: string, jumpCredentials?: SshConnectRequest["jumpCredentials"]) =>
    invoke<HostKeyInfo>("ssh_probe", { hostId, ...(jumpCredentials ? { jumpCredentials } : {}) }),
  sshTestConnection: (
    id: string,
    hostId: string,
    jumpCredentials: SshConnectRequest["jumpCredentials"],
  ) => invoke<ConnectionQuality>("ssh_test_connection", { id, hostId, jumpCredentials }),
  sshCancelTest: (id: string) => invoke<void>("ssh_cancel_test", { id }),
  sshTrust: (
    hostId: string,
    fingerprint: string,
    jumpCredentials?: SshConnectRequest["jumpCredentials"],
    expectedHostId?: string,
  ) =>
    invoke<HostKeyInfo>("ssh_trust", {
      hostId,
      fingerprint,
      ...(jumpCredentials ? { jumpCredentials } : {}),
      ...(expectedHostId ? { expectedHostId } : {}),
    }),
  sshConnect: (request: SshConnectRequest) => invoke<SshSession>("ssh_connect", { request }),
  sshAttach: (sessionId: string) => invoke<void>("ssh_attach", { sessionId }),
  sshDetach: (sessionId: string) => invoke<number>("ssh_detach", { sessionId }),
  sshWrite: (sessionId: string, data: string) => invoke<void>("ssh_write", { sessionId, data }),
  sshResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("ssh_resize", { sessionId, cols, rows }),
  sshDisconnect: (sessionId: string) => invoke<void>("ssh_disconnect", { sessionId }),
  sshInstallKey: (
    hostId: string,
    password: string | null,
    jumpCredentials?: SshConnectRequest["jumpCredentials"],
  ) =>
    invoke<InstalledKey>("ssh_install_key", {
      hostId,
      password,
      ...(jumpCredentials ? { jumpCredentials } : {}),
    }),
  sshSessions: () => invoke<SshSession[]>("ssh_sessions"),

  knownHostsList: () => invoke<KnownHostEntry[]>("known_hosts_list"),
  knownHostsForget: (host: string, port: number, expected?: KnownHostEntry) =>
    invoke<boolean>("known_hosts_forget", { host, port, ...(expected ? { expected } : {}) }),

  historyRecord: (hostId: string, command: string) =>
    invoke<HistoryEntry | null>("history_record", { hostId, command }),
  historyList: (hostId: string, limit?: number) =>
    invoke<HistoryEntry[]>("history_list", { hostId, limit: limit ?? null }),
  historyDelete: (id: number) => invoke<void>("history_delete", { id }),
  historyClear: (hostId: string) => invoke<void>("history_clear", { hostId }),

  pluginsList: () => invoke<PluginInfo[]>("plugins_list"),
  pluginSecurityState: () => invoke<PluginSecurityState>("plugin_security_state"),
  pluginSetRestricted: (enabled: boolean) =>
    invoke<PluginSecurityState>("plugin_set_restricted", { enabled }),
  pluginSetPermissions: (
    id: string,
    permissions: string[] | null,
    expectedFingerprint: string | null,
  ) => invoke<void>("plugin_set_permissions", { id, permissions, expectedFingerprint }),
  pluginPrepareStart: (
    id: string,
    expectedFingerprint: string,
    expectedPackages: PackageReview[],
  ) => invoke<StartPermit>("plugin_prepare_start", { id, expectedFingerprint, expectedPackages }),
  pluginActivationPlan: (id: string, expectedFingerprint: string) =>
    invoke<ActivationPlan>("plugin_activation_plan", { id, expectedFingerprint }),
  pluginStart: (id: string, permit: StartPermit | null) =>
    invoke<PluginInfo>("plugin_start", { id, permit }),
  pluginStop: (id: string) => invoke<PluginInfo>("plugin_stop", { id }),
  pluginSetEnabled: (id: string, enabled: boolean) =>
    invoke<PluginInfo>("plugin_set_enabled", { id, enabled }),
  pluginInstall: (path: string) => invoke<PluginInfo>("plugin_install", { path }),
  pluginInspect: (path: string) =>
    invoke<
      Pick<
        PluginInfo,
        | "id"
        | "name"
        | "version"
        | "permissions"
        | "apiVersion"
        | "runtime"
        | "themes"
        | "frontendAssetBytes"
      >
    >("plugin_inspect", { path }),
  pluginPickFolder: (title?: string) =>
    invoke<string | null>("plugin_pick_folder", { title: title ?? null }),
  pluginPickExecutable: (title?: string) =>
    invoke<string | null>("plugin_pick_executable", { title: title ?? null }),
  pluginPickArchive: () => invoke<string | null>("plugin_pick_archive"),
  pluginUninstall: (id: string) => invoke<void>("plugin_uninstall", { id }),
  pluginReload: () => invoke<PluginInfo[]>("plugin_reload"),
  pluginRenderView: (id: string, view: string, locale: string | undefined, runtimeId: string) =>
    invoke<unknown>("plugin_render_view", { id, view, locale: locale ?? null, runtimeId }),
  pluginRun: (id: string, command: string, input: Record<string, unknown>, runtimeId: string) =>
    invoke<unknown>("plugin_run", { id, command, input, runtimeId }),
  pluginOpenDir: () => invoke<void>("plugin_open_dir"),
  marketplaceInstall: (id: string, sha256: string, data: string) =>
    invoke<PluginInfo>("marketplace_install", { id, sha256, data }),
  pluginConfig: () => invoke<PluginConfig>("plugin_config"),
  pluginSourcesSave: (sources: MarketSource[]) =>
    invoke<PluginConfig>("plugin_sources_save", { sources }),
  pluginSourceTest: (url: string) => invoke<number>("plugin_source_test", { url }),
  marketplaceCatalogue: (sourceId: string, refresh = false) =>
    invoke<MarketCatalogue>("marketplace_catalogue", { sourceId, refresh }),
  marketplaceDownload: (
    sourceId: string,
    id: string,
    version: string,
    sha256: string,
    taskId: string,
    update: boolean,
  ) =>
    invoke<PluginInfo>("marketplace_download", { sourceId, id, version, sha256, taskId, update }),
  downloadCancel: (taskId: string) => invoke<boolean>("plugin_download_cancel", { taskId }),
  nodeDetect: () => invoke<NodeRuntimeInfo>("node_detect"),
  nodeInstall: (taskId: string) => invoke<NodeRuntimeInfo>("node_install", { taskId }),
  nodePick: () => invoke<string | null>("node_pick"),
  nodeSetPath: (path: string | null) => invoke<NodeRuntimeInfo>("node_set_path", { path }),
  nodeAllowSystem: (allowed: boolean) => invoke<NodeRuntimeInfo>("node_allow_system", { allowed }),

  remoteStats: (sessionId: string) => invoke<RemoteStats>("remote_stats", { sessionId }),
  remoteProcesses: (sessionId: string) =>
    invoke<RemoteProcess[]>("remote_processes", { sessionId }),
  remoteProcessLaunch: (sessionId: string, command: string, cwd: string) =>
    invoke<number>("remote_process_launch", { sessionId, command, cwd }),
  remoteKillTree: (sessionId: string, pid: number, expectedStartTicks: number) =>
    invoke<void>("remote_kill_tree", { sessionId, pid, expectedStartTicks }),
  remoteProcessExecutable: (sessionId: string, pid: number, expectedStartTicks: number) =>
    invoke<string>("remote_process_executable", { sessionId, pid, expectedStartTicks }),
  remoteKill: (sessionId: string, pid: number, expectedStartTicks?: number) =>
    invoke<void>("remote_kill", { sessionId, pid, expectedStartTicks }),

  sftpList: (sessionId: string, path?: string | null) =>
    invoke<Listing>("sftp_list", { sessionId, path: path ?? null }),
  localList: (path?: string | null) => invoke<Listing>("local_list", { path: path ?? null }),
  filesSearch: (
    requestId: string,
    sessionId: string | null,
    root: string,
    query: string,
    content: boolean,
    selection?: SearchQuery,
  ) =>
    invoke<{
      matches: { path: string; line: number; column: number; preview: string }[];
      limited: boolean;
      skipped: number;
    }>("files_search", { requestId, sessionId, root, query, content, selection }),
  filesSearchCancel: (requestId: string) => invoke<void>("files_search_cancel", { requestId }),
  searchPreviewLocal: (path: string) => invoke<TextFile>("search_preview_local", { path }),
  localHome: () => invoke<string>("local_home"),
  sftpMkdir: (sessionId: string, path: string) => invoke<void>("sftp_mkdir", { sessionId, path }),
  sftpRename: (sessionId: string, from: string, to: string, overwrite = false) =>
    invoke<void>("sftp_rename", { sessionId, from, to, overwrite }),
  sftpDelete: (sessionId: string, path: string, isDir: boolean, permanent = false) =>
    invoke<void>("sftp_delete", { sessionId, path, isDir, permanent }),
  localMkdir: (path: string) => invoke<void>("local_mkdir", { path }),
  localCreateFile: (path: string) => invoke<void>("local_create_file", { path }),
  localRename: (from: string, to: string, overwrite = false) =>
    invoke<void>("local_rename", { from, to, overwrite }),
  filesHistory: (sessionId: string | null) =>
    invoke<FileHistoryEntry[]>("files_history", { sessionId }),
  filesForget: (sessionId: string | null, id: string) =>
    invoke<void>("files_forget", { sessionId, id }),
  filesUndo: (sessionId: string | null, id: string, redo = false) =>
    invoke<void>("files_undo", { sessionId, id, redo }),
  localDelete: (path: string, isDir: boolean, permanent = false) =>
    invoke<void>("local_delete", { path, isDir, permanent }),
  sftpCreateFile: (sessionId: string, path: string) =>
    invoke<void>("sftp_create_file", { sessionId, path }),
  sftpCopy: (sessionId: string, from: string, to: string, overwrite = false) =>
    invoke<void>("sftp_copy", { sessionId, from, to, overwrite }),
  localCopy: (from: string, to: string, overwrite = false) =>
    invoke<void>("local_copy", { from, to, overwrite }),

  localReadText: (path: string, encoding?: string) =>
    invoke<TextFile>("local_read_text", { path, encoding }),
  localWriteText: (
    path: string,
    content: string,
    baseline: string,
    encoding: string,
    bom: boolean,
    baselineEncoding?: string,
    baselineBom?: boolean,
  ) =>
    invoke<void>("local_write_text", {
      path,
      content,
      baseline,
      options: { encoding, bom, baselineEncoding, baselineBom },
    }),
  sftpReadText: (sessionId: string, path: string, encoding?: string) =>
    invoke<TextFile>("sftp_read_text", { sessionId, path, encoding }),
  sftpSetupNativeSave: (sessionId: string, path: string) =>
    invoke<boolean>("sftp_setup_native_save", { sessionId, path }),
  sftpWriteText: (
    sessionId: string,
    path: string,
    content: string,
    baseline?: string,
    encoding?: string,
    bom?: boolean,
    baselineEncoding?: string,
    baselineBom?: boolean,
  ) =>
    invoke<void>("sftp_write_text", {
      sessionId,
      path,
      content,
      baseline,
      options: { encoding, bom, baselineEncoding, baselineBom },
    }),

  editorCleanupList: () => invoke<EditorCleanup[]>("editor_cleanup_list"),
  editorSaveCancel: (id: string) => invoke<void>("editor_save_cancel", { id }),
  editorCleanupRetry: (id: string) => invoke<void>("editor_cleanup_retry", { id }),

  fsTransfer: (
    fromSession: string | null,
    fromPath: string,
    toSession: string | null,
    toPath: string,
    removeSource: boolean,
    overwrite = false,
    batch?: TransferBatch,
  ) =>
    invoke<string>("fs_transfer", {
      fromSession,
      fromPath,
      toSession,
      toPath,
      removeSource,
      overwrite,
      batch,
    }),
  transferCancel: (transferId: string) => invoke<void>("transfer_cancel", { transferId }),

  saveHostEditor: (edit: HostEdit) => invoke<HostSaved>("host_editor_save", { edit }),
  credentialStatus: (hostId: string) => invoke<boolean>("credential_status", { hostId }),

  importCss: () => invoke<string | null>("user_css_import"),
  exportCss: (css: string) => invoke<string | null>("user_css_export", { css }),

  keyImport: (content: string) => invoke<string>("key_import", { content }),
  keyPick: () => invoke<string | null>("key_pick"),
};

export const events = {
  onSettingsProfilesChanged: (cb: () => void, signal?: AbortSignal): Promise<UnlistenFn> =>
    nativeEvents.on("settings-profiles://changed", cb, signal),
  onPluginActivation: (
    handler: (request: FrontendActivation) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("plugin://activate-frontend", handler, signal),
  onEditorCleanupChanged: (handler: () => void, signal?: AbortSignal): Promise<UnlistenFn> =>
    nativeEvents.on("editor://cleanup-changed", handler, signal),
  onTransfersChanged: (handler: () => void, signal?: AbortSignal): Promise<UnlistenFn> =>
    nativeEvents.on("sftp://changed", handler, signal),
  onPluginEvent: (
    handler: (payload: PluginEvent) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("plugin://event", handler, signal),
  onPluginSecurity: (
    handler: (payload: PluginSecurityState) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("plugin:security-changed", handler, signal),
  onPluginDownload: (
    handler: (payload: PluginDownload) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("plugins://download", handler, signal),
  onPluginConfig: (
    handler: (payload: PluginConfig) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("plugins://config", handler, signal),
  onSettingsChanged: (
    handler: (settings: Settings) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("settings://changed", handler, signal),
  onUpdateState: (
    handler: (state: UpdateState) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("update://state", handler, signal),
  onNavigate: (handler: (page: string) => void, signal?: AbortSignal): Promise<UnlistenFn> =>
    nativeEvents.on("ui://navigate", handler, signal),
  onWindowSuspend: (handler: (token: number) => void, signal?: AbortSignal): Promise<UnlistenFn> =>
    nativeEvents.on("ui://suspend", handler, signal),
  onWindowResume: (handler: () => void, signal?: AbortSignal): Promise<UnlistenFn> =>
    nativeEvents.on("ui://resume", handler, signal),
  onSshData: (
    handler: (payload: SshDataPayload) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("ssh://data", handler, signal),
  onSshClosed: (
    handler: (payload: SshClosedPayload) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("ssh://closed", handler, signal),
  onPluginState: (
    handler: (payload: PluginInfo) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("plugin://state", handler, signal),
  onTransfer: (
    handler: (payload: TransferEvent) => void,
    signal?: AbortSignal,
  ): Promise<UnlistenFn> => nativeEvents.on("sftp://transfer", handler, signal),
};
