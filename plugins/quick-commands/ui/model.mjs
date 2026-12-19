export const STORAGE_KEY = "commands.v1";
export const MAX_COMMANDS = 128;
export const MAX_NAME_LENGTH = 120;
export const MAX_COMMAND_LENGTH = 8000;
export const MAX_DESCRIPTION_LENGTH = 1000;
const MAX_STORAGE_BYTES = 224 * 1024;
const COMMAND_FIELDS = new Set(["id", "name", "command", "description"]);

export function isCommandList(value) {
  if (!Array.isArray(value) || value.length > MAX_COMMANDS) return false;
  const ids = new Set();
  const names = new Set();
  for (const item of value) {
    if (item === null || typeof item !== "object") return false;
    const fields = Object.keys(item);
    if (fields.length !== COMMAND_FIELDS.size || fields.some((key) => !COMMAND_FIELDS.has(key))) {
      return false;
    }
    if (
      typeof item.id !== "string" ||
      item.id.length === 0 ||
      item.id.length > 80 ||
      item.id.includes("\0") ||
      typeof item.name !== "string" ||
      item.name.trim().length === 0 ||
      item.name.length > MAX_NAME_LENGTH ||
      item.name.includes("\0") ||
      typeof item.command !== "string" ||
      item.command.trim().length === 0 ||
      item.command.length > MAX_COMMAND_LENGTH ||
      item.command.includes("\0") ||
      typeof item.description !== "string" ||
      item.description.length > MAX_DESCRIPTION_LENGTH ||
      item.description.includes("\0")
    ) {
      return false;
    }
    const name = item.name.toLocaleLowerCase();
    if (ids.has(item.id) || names.has(name)) return false;
    ids.add(item.id);
    names.add(name);
  }
  const bytes = new globalThis.TextEncoder()
    .encode(JSON.stringify({ [STORAGE_KEY]: value }))
    .byteLength;
  return bytes <= MAX_STORAGE_BYTES;
}

export function uniqueId() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `command-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

export function normalizeTerminalTabId(value) {
  return typeof value === "string" && value.startsWith("terminal:") && value.length > 9
    ? value.slice("terminal:".length)
    : null;
}

export function terminalWriteData(action, text) {
  if (action === "insert") return text;
  if (action === "run") return `${text}\r`;
  throw new Error("Unknown terminal action.");
}

export function terminalTargets(workspace, sessions) {
  if (!workspace || !Array.isArray(workspace.tabs) || !Array.isArray(workspace.panes)) {
    throw new Error("The host did not return a valid workspace snapshot.");
  }
  if (!Array.isArray(sessions))
    throw new Error("The host did not return a valid SSH session list.");

  const activeIds = new Set();
  for (const pane of workspace.panes) {
    if (pane && typeof pane.activeId === "string") activeIds.add(pane.activeId);
  }
  const activeId = typeof workspace.activeId === "string" ? workspace.activeId : null;
  const connected = new Map();
  for (const session of sessions) {
    if (
      session &&
      typeof session.id === "string" &&
      typeof session.hostId === "string" &&
      typeof session.title === "string" &&
      typeof session.address === "string" &&
      !connected.has(session.id)
    ) {
      connected.set(session.id, session);
    }
  }

  const bySession = new Map();
  const terminals = [];
  for (const tab of workspace.tabs) {
    if (!tab || tab.kind !== "terminal" || typeof tab.id !== "string") continue;
    const sessionId = normalizeTerminalTabId(tab.id);
    const session = sessionId ? connected.get(sessionId) : null;
    if (!session) continue;
    const isActive = tab.id === activeId || activeIds.has(tab.id);
    const existing = bySession.get(session.id);
    if (existing) {
      existing.isActive ||= isActive;
      continue;
    }
    const terminal = {
      id: session.id,
      tabId: tab.id,
      title: session.title,
      address: session.address,
      isActive,
    };
    bySession.set(session.id, terminal);
    terminals.push(terminal);
  }
  return terminals.sort((left, right) => Number(right.isActive) - Number(left.isActive));
}

export async function readTargetSnapshot(api, signal) {
  const options = { signal, timeoutMs: 10000 };
  const [workspace, sessions] = await Promise.all([
    api.call("workspace.snapshot", {}, options),
    api.call("sessions.list", {}, options),
  ]);
  if (signal.aborted) {
    const error = new Error("The target refresh was cancelled.");
    error.name = "AbortError";
    throw error;
  }
  return terminalTargets(workspace, sessions);
}
