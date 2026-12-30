import { useMemo, useSyncExternalStore } from "react";
import { usePlugins } from "@/store/plugins";
import { bindShortcutProvider, scopedShortcutCandidates } from "@/lib/keyboard/routing";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, isTauri } from "@/lib/api/ipc";
import { fs } from "@/lib/files/fs";
import { useFileIconResolver } from "@/lib/files/icons";
import { sameSource } from "@/lib/files/dnd";
import { watchCutCompletion } from "@/lib/files/cutCompletion";
import { readFileViewPreferences, writeFileViewPreferences } from "@/lib/files/preferences";
import {
  directoryFavoritesSnapshot,
  projectDirectoryFavorites,
} from "@/lib/files/directoryFavorites";
import { subscribeHabits } from "@/lib/habits/storage";
import { matchesPreview, previewKind, previewProviders } from "@/lib/files/preview";
import { domainEvents } from "@/lib/events/domain";
import { fileMenuCommands, runFileMenuCommand } from "@/lib/plugins/files/fileMenu";
import { discoverMountedFileActions, revealMountedFile } from "@/lib/plugins/files/mountFileMenu";
import { copyText } from "@/lib/session/clipboard";
import { useViewState } from "@/lib/session/workspace/viewState";
import { useDialogs } from "@/store/ui/dialogs";
import { useSsh } from "@/store/session/ssh";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";
import { useSearchRoots } from "@/store/files/searchRoots";
import { useFileClipboard } from "@/store/files/fileClipboard";
import { useFilePreview } from "@/store/files/filePreview";
import { useFileHighlights } from "@/store/files/fileHighlights";
import { useHabits } from "@/store/habits/habits";
import { FileBrowserSurface } from "../components/FileBrowserSurface";
import { FileRemoteDialog } from "../components/FileRemoteDialog";
import { filePagePreferenceProjection, type FilePageServices } from "./filePageServices";
import { setOwnedDirectoryFavorite } from "./directoryFavoriteOwner";

/** The main coordinator owns these effects. Shared rendering never imports
 * this module; a native adapter must supply its own authority and read models. */
export const mainFilePageServices: FilePageServices = {
  useModel() {
    const sessions = useSsh((state) => state.sessions);
    const hosts = useHosts((state) => state.hosts);
    const habitsReady = useHabits((state) => state.ready);
    const raw = useSyncExternalStore(subscribeHabits, directoryFavoritesSnapshot);
    const directoryFavorites = useMemo(
      () => (habitsReady || !isTauri() ? projectDirectoryFavorites(raw, sessions, hosts) : {}),
      [habitsReady, raw, sessions, hosts],
    );
    return {
      sessions,
      hosts,
      directoryFavorites,
      clip: useFileClipboard((state) => state.clip),
      settings: filePagePreferenceProjection(useSettings((state) => state.settings)),
      highlights: useFileHighlights((state) => state.bySource),
      resolveFileIcon: useFileIconResolver(),
    };
  },
  getState: () => ({
    sessions: useSsh.getState().sessions,
    clip: useFileClipboard.getState().clip,
    settings: filePagePreferenceProjection(useSettings.getState().settings),
    tabs: useWorkspace.getState().tabs,
  }),
  setDirectoryFavorite(sessionId, path, saved) {
    const session = useSsh.getState().sessions.find((item) => item.id === sessionId);
    return setOwnedDirectoryFavorite(session, path, saved);
  },
  useViewState,
  fs,
  sameFilesystem(left, right) {
    if (sameSource(left, right)) return true;
    if (left.kind !== "remote" || right.kind !== "remote") return false;
    const sessions = useSsh.getState().sessions;
    const a = sessions.find((item) => item.id === left.sessionId);
    const b = sessions.find((item) => item.id === right.sessionId);
    return !!a && !!b && a.hostId === b.hostId && a.address === b.address;
  },
  workspace: {
    setFileSession: (...args) => useWorkspace.getState().setFileSession(...args),
    retainFilePane: (...args) => useWorkspace.getState().retainFilePane(...args),
    renameTab: (...args) => useWorkspace.getState().renameTab(...args),
    openFilePane: (...args) => useWorkspace.getState().openFilePane(...args),
    splitTab: (...args) => useWorkspace.getState().splitTab(...args),
    openLocalEditor: (...args) => useWorkspace.getState().openLocalEditor(...args),
  },
  searchRoots: {
    publish: (...args) => useSearchRoots.getState().publish(...args),
    remove: (...args) => useSearchRoots.getState().remove(...args),
  },
  confirm: (options) => useDialogs.getState().confirm(options),
  openConnect: (host, after) => useDialogs.getState().openConnect(host, after),
  openEditor: (session, path) => useWorkspace.getState().openEditor(session, path),
  preview: (path, source, browser, follow) => {
    if (browser) useFilePreview.getState().browse(path, source, browser, follow);
    else useFilePreview.getState().show(path, 0, 0, source);
  },
  previewKind(path) {
    const provider = previewProviders(usePlugins.getState().items).find((item) =>
      matchesPreview(item, path),
    );
    return provider?.renderer ?? previewKind(path);
  },
  setClip: (clip) => useFileClipboard.getState().set(clip),
  copyText: (text) => copyText(text),
  watchCutCompletion: (...args) => watchCutCompletion(...args),
  fileMenuCommands: (source, entry) => fileMenuCommands(usePlugins.getState().items, source, entry),
  runFileMenuCommand: (...args) => runFileMenuCommand(...args),
  discoverMountedFileActions: (...args) => discoverMountedFileActions(...args),
  revealMountedFile: (...args) => revealMountedFile(...args),
  events: domainEvents,
  windowLabel() {
    try {
      return isTauri() ? getCurrentWebview().label : "main";
    } catch {
      return "main";
    }
  },
  readPreferences: readFileViewPreferences,
  writePreferences: writeFileViewPreferences,
  bindShortcuts: bindShortcutProvider,
  shortcutCandidates: scopedShortcutCandidates,
  openLatestLog: () => api.openLatestLog(),
  revealLocalPath: (path) => api.revealLocalPath(path),
  async onNativeDrop(receive) {
    if (!isTauri()) return () => {};
    return getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== "drop") return;
      const scale = window.devicePixelRatio || 1;
      receive(
        event.payload.paths,
        event.payload.position.x / scale,
        event.payload.position.y / scale,
      );
    });
  },
  FileBrowserSurface,
  FileRemoteDialog,
};
