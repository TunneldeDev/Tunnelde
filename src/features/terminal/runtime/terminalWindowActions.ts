import type { PanelLease } from "@/lib/panels/native/windowProtocol";
import type { TerminalWindowCommand } from "./terminalWindowModel";
import { terminalDisplaySession } from "./terminalWindowPublication";
import { useWorkspace } from "@/store/workspace";
import { useSettings } from "@/store/preferences/settings";
import { useSsh } from "@/store/session/ssh";
import { api } from "@/lib/api/ipc";
import { MONO_FONT_OPTIONS } from "@/lib/prefs/defaults";
import type { MonoFont, SshSession } from "@/lib/api/types";
import { recordTerminalCommand } from "@/lib/session/history";
import { sessionSuggestionHistory } from "./terminalSuggestionHistory";

const historyReaders = new WeakMap<SshSession, ReturnType<typeof sessionSuggestionHistory>>();

/** Native admission already pins the exact bound resource/lease through this
 * effect. The request cannot name another session/host or arbitrary preference. */
export async function executeTerminalWindowAction(
  lease: PanelLease,
  command: TerminalWindowCommand,
  show: () => Promise<unknown>,
) {
  if (
    !lease.panelId.startsWith("terminal:") ||
    !useWorkspace.getState().tabs.some((tab) => tab.kind === "terminal" && tab.id === lease.panelId)
  )
    throw new Error("panel.window.staleOwner");
  const session = terminalDisplaySession(lease.panelId);
  if (!session) throw new Error("ssh.sessionMissing");
  switch (command.operation) {
    case "setAlias":
      useWorkspace.getState().setTerminalAlias(lease.panelId, command.alias);
      return null;
    case "disconnect": {
      let failure: unknown;
      await useSsh.getState().disconnect(session.id, (error) => {
        failure = error;
      });
      if (failure) throw failure;
      return null;
    }
    case "openProcesses":
    case "openMonitor":
    case "openSftp":
    case "openHistory":
      if (!useSsh.getState().sessions.some((item) => item.id === session.id))
        throw new Error("ssh.sessionMissing");
      await show();
      if (command.operation === "openSftp") useWorkspace.getState().openSftp(session);
      else if (command.operation === "openProcesses")
        useWorkspace.getState().openProcesses(session);
      else if (command.operation === "openMonitor") useWorkspace.getState().openMonitor(session);
      else useWorkspace.getState().openHistory(session);
      return null;
    case "font":
      if (!MONO_FONT_OPTIONS.some((option) => option.value === command.font))
        throw new Error("invalid:monoFont");
      await useSettings.getState().update({ monoFont: command.font as MonoFont });
      return null;
    case "clipboardRead":
      return api.clipboardReadText();
    case "clipboardWrite":
      await api.clipboardWriteText(command.text);
      return null;
    case "suggestionHistory": {
      // Display metadata outlives the PTY. Only a live session can request history.
      const { id, hostId } = session;
      const live = () =>
        useSettings.getState().settings.terminalCommandSuggestions &&
        !useSsh.getState().disconnectingSessionIds.includes(id) &&
        useSsh.getState().sessions.find((item) => item.id === id && item.hostId === hostId);
      const owner = live();
      if (!hostId || !owner) return null;
      let reader = historyReaders.get(owner);
      if (!reader) {
        reader = sessionSuggestionHistory(id);
        historyReaders.set(owner, reader);
      }
      const commands = await reader.read(hostId);
      return live() === owner ? { hostId, commands } : null;
    }
    case "recordCommand":
      if (useSettings.getState().settings.recordTerminalHistory && session.hostId)
        await recordTerminalCommand(session.hostId, command.command);
      return null;
  }
}
