import type { Host, SshSession } from "@/lib/api/types";
import { FILE_VIEW_HABIT_PREFIX, habitStorage } from "@/lib/habits/storage";

// One private file habit, outside the per-pane layout cache.
export const DIRECTORY_FAVORITES_KEY = `${FILE_VIEW_HABIT_PREFIX}directory-favorites`;
const MAX_RECORD_BYTES = 32 * 1024;
const MAX_FAVORITES_PER_HOST = 50;
const encoder = new TextEncoder();

export type DirectoryFavoritesBySession = Readonly<Record<string, readonly string[]>>;

export function isFavoriteDirectory(path: unknown): path is string {
  // Use SFTP's absolute spelling, including /C:/ on Windows OpenSSH.
  return (
    typeof path === "string" &&
    path.startsWith("/") &&
    path.length <= 8192 &&
    !path.includes("\0") &&
    !path.split("/").some((part) => part === "." || part === "..")
  );
}

export function savedDirectoryIdentity(session: SshSession, hosts: readonly Host[]) {
  const host = hosts.find((entry) => entry.id === session.hostId);
  if (
    !host ||
    host.source ||
    host.id.startsWith("source:") ||
    (host.protocol ?? "ssh") !== "ssh" ||
    session.purpose ||
    session.address !== `${host.username}@${host.host}:${host.port}`
  )
    return null;
  // Same identity as retained remote file panes. No host object, credentials,
  // authentication method, private key path or session ID is stored.
  return JSON.stringify([host.id, session.address]);
}

export const directoryFavoritesSnapshot = () => habitStorage.getItem(DIRECTORY_FAVORITES_KEY);

function decodeFavorites(raw: string | null) {
  const records = new Map<string, string[]>();
  if (!raw || raw.length > MAX_RECORD_BYTES || encoder.encode(raw).length > MAX_RECORD_BYTES)
    return records;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return records;
    for (const [identity, paths] of Object.entries(parsed)) {
      if (!Array.isArray(paths)) continue;
      const accepted = [...new Set(paths.filter(isFavoriteDirectory))].slice(
        0,
        MAX_FAVORITES_PER_HOST,
      );
      if (accepted.length) records.set(identity, accepted);
    }
  } catch {
    // A malformed cache entry contributes no favorites.
  }
  return records;
}

export function countStoredDirectoryFavorites(raw: string) {
  return [...decodeFavorites(raw).values()].reduce((count, paths) => count + paths.length, 0);
}

export function projectDirectoryFavorites(
  raw: string | null,
  sessions: readonly SshSession[],
  hosts: readonly Host[],
): DirectoryFavoritesBySession {
  const records = decodeFavorites(raw);
  return Object.fromEntries(
    sessions.flatMap((session) => {
      const identity = savedDirectoryIdentity(session, hosts);
      return identity ? [[session.id, records.get(identity) ?? []]] : [];
    }),
  );
}

/** Synchronous read/modify/write in the main document, shared by all file panels. */
export function writeDirectoryFavorite(identity: string, path: string, saved: boolean) {
  const records = decodeFavorites(directoryFavoritesSnapshot());
  const current = records.get(identity) ?? [];
  if (current.includes(path) === saved) return;
  const next = saved ? [path, ...current] : current.filter((item) => item !== path);
  if (next.length > MAX_FAVORITES_PER_HOST) throw new Error("sftp.favoriteLimit");
  if (next.length) records.set(identity, next);
  else records.delete(identity);
  if (!records.size) {
    habitStorage.removeItem(DIRECTORY_FAVORITES_KEY);
    return;
  }
  const encoded = JSON.stringify(Object.fromEntries(records));
  if (encoder.encode(encoded).length > MAX_RECORD_BYTES) throw new Error("sftp.favoriteLimit");
  habitStorage.setItem(DIRECTORY_FAVORITES_KEY, encoded);
}
