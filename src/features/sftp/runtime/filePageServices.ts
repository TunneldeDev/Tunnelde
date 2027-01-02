import type { NativeFileHover } from "@/lib/events/nativeDrop";
import type { bindShortcutProvider, scopedShortcutCandidates } from "@/lib/keyboard/routing";
import type { FileEntry, FsSource, Host, Settings, SshSession } from "@/lib/api/types";
import type { FileSystem } from "@/lib/files/fs";
import type { FileIconResolver } from "@/lib/files/icons";
import type { PasteClip } from "@/lib/files/dnd";
import type { FileViewPreferences } from "@/lib/files/view";
import type { DirectoryFavoritesBySession } from "@/lib/files/directoryFavorites";
import type { FilesChanged } from "@/lib/events/domain";
import type { FileMenuContribution } from "@/lib/plugins/files/fileMenu";
import type {
  discoverMountedFileActions,
  revealMountedFile,
} from "@/lib/plugins/files/mountFileMenu";
import type { useWorkspace } from "@/store/workspace";
import type { useFileHighlights } from "@/store/files/fileHighlights";
import type { ConfirmOptions } from "@/store/ui/dialogs";
import type { useViewState } from "@/lib/session/workspace/viewState";
import type { FileBrowserSurface } from "../components/FileBrowserSurface";
import type { FileRemoteDialog } from "../components/FileRemoteDialog";

export const filePagePreferenceKeys = [
  "filesShowHidden",
  "filesFoldersFirst",
  "filesSortBy",
  "filesSortDirection",
  "preloadDirs",
  "preloadCount",
  "lightweightMode",
] as const satisfies readonly (keyof Settings)[];
export type FilePagePreferences = Pick<Settings, (typeof filePagePreferenceKeys)[number]>;
export function filePagePreferenceProjection(settings: Settings): FilePagePreferences {
  return Object.fromEntries(
    filePagePreferenceKeys.map((key) => [key, settings[key]]),
  ) as FilePagePreferences;
}
type Workspace = ReturnType<typeof useWorkspace.getState>;
export interface FilePageModel {
  sessions: SshSession[];
  hosts: Host[];
  directoryFavorites: DirectoryFavoritesBySession;
  clip: PasteClip | null;
  settings: FilePagePreferences;
  highlights: ReturnType<typeof useFileHighlights.getState>["bySource"];
  resolveFileIcon: FileIconResolver;
}
/** Owner-supplied boundary, not a public plugin capability. A satellite must
 * provide scoped read models and leased effects, never writable main stores.
 * The service identity/hook implementations stay fixed for a renderer lifetime. */
export interface FilePageServices {
  rendered?(ready: boolean): void;
  preserveDraftOnBlur?(): boolean;
  useModel(): FilePageModel;
  getState(): Pick<FilePageModel, "sessions" | "clip" | "settings"> & { tabs: Workspace["tabs"] };
  useViewState: typeof useViewState;
  fs: Omit<FileSystem, "readText" | "writeText"> &
    Partial<Pick<FileSystem, "readText" | "writeText">>;
  sameFilesystem(left: FsSource, right: FsSource): boolean;
  workspace: Pick<
    Workspace,
    | "setFileSession"
    | "retainFilePane"
    | "renameTab"
    | "openFilePane"
    | "splitTab"
    | "openLocalEditor"
  >;
  searchRoots: {
    publish(
      id: string,
      roots: { id: string; tabId: string; path: string; sessionId: string | null }[],
    ): void;
    remove(id: string): void;
  };
  confirm(options: ConfirmOptions): void;
  openConnect(host: Host, after: "sftp"): void;
  openEditor(session: SshSession, path: string): void;
  preview(
    path: string,
    source: FsSource,
    browser?: { id: string; paths: string[] },
    follow?: boolean,
  ): void;
  previewKind(path: string): string;
  setClip(clip: PasteClip | null): void;
  copyText(text: string): void;
  watchCutCompletion(id: string, onDone: () => void, isRelevant: () => boolean): void;
  fileMenuCommands(source: FsSource, entry: FileEntry): FileMenuContribution[];
  runFileMenuCommand(
    action: FileMenuContribution,
    source: FsSource,
    entry: FileEntry,
  ): Promise<void>;
  discoverMountedFileActions: typeof discoverMountedFileActions;
  revealMountedFile: typeof revealMountedFile;
  events: {
    onFiles(receive: (payload: FilesChanged) => void, signal: AbortSignal): Promise<() => void>;
    filesChanged(payload: FilesChanged): void;
  };
  windowLabel(): string;
  readPreferences(key: string, defaults: FileViewPreferences): FileViewPreferences;
  writePreferences(key: string, view: FileViewPreferences): void;
  setDirectoryFavorite(sessionId: string, path: string, saved: boolean): Promise<void>;
  bindShortcuts: typeof bindShortcutProvider;
  shortcutCandidates: typeof scopedShortcutCandidates;
  openLatestLog(): Promise<void>;
  revealLocalPath(path: string): Promise<void>;
  onNativeDrop(
    receive: (paths: string[], x: number, y: number) => void,
    hover?: (position: NativeFileHover | null) => void,
  ): Promise<() => void>;
  FileBrowserSurface: typeof FileBrowserSurface;
  FileRemoteDialog: typeof FileRemoteDialog;
}
