import { isTauri } from "@/lib/api/ipc";
import type { SshSession } from "@/lib/api/types";
import {
  isFavoriteDirectory,
  savedDirectoryIdentity,
  writeDirectoryFavorite,
} from "@/lib/files/directoryFavorites";
import { saveChangedHabits, useHabits } from "@/store/habits/habits";
import { useHosts } from "@/store/hosts/hosts";
import { useSsh } from "@/store/session/ssh";
import type { WorkspaceTab } from "@/store/workspace";

export function panelDirectorySessions(tab: WorkspaceTab, registered: readonly SshSession[]) {
  const selected = tab.fileSessionIds ?? (tab.fileSessionId ? [tab.fileSessionId] : []);
  return useSsh
    .getState()
    .sessions.filter(
      (session) =>
        selected.includes(session.id) &&
        registered.some(
          (previous) =>
            previous.id === session.id &&
            previous.hostId === session.hostId &&
            previous.address === session.address,
        ),
    );
}

export async function setOwnedDirectoryFavorite(
  session: SshSession | undefined,
  path: unknown,
  saved: unknown,
) {
  const identity = session && savedDirectoryIdentity(session, useHosts.getState().hosts);
  if (!identity || !isFavoriteDirectory(path) || typeof saved !== "boolean")
    throw new Error("sftp.favoriteSaveFailed");
  if (isTauri() && !useHabits.getState().ready) throw new Error("sftp.favoriteSaveFailed");
  writeDirectoryFavorite(identity, path, saved);
  await saveChangedHabits();
}
