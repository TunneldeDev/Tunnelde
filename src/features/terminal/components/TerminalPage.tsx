import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { Activity, Clock, FolderTree, List, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import type { TerminalViewServices } from "../runtime/terminalViewServices";

import { StatusDot } from "@/components/ui/display/Misc";
import { IconButton } from "@/components/ui/form/Button";
import { Select } from "@/components/ui/form/Select";
import { api, events, isTauri } from "@/lib/api/ipc";
import type { MonoFont } from "@/lib/api/types";
import { type TerminalBridge } from "@/lib/extensions/terminal/bridge";
import { MONO_FONT_OPTIONS } from "@/lib/prefs/defaults";
import { copyText } from "@/lib/session/clipboard";
import { recordTerminalCommand } from "@/lib/session/history";
import { type CommandCapture } from "@/lib/session/terminalInput";
import { useContextMenu } from "@/store/ui/contextMenu";
import { useDialogs } from "@/store/ui/dialogs";
import { useSettings } from "@/store/preferences/settings";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";
import { TerminalSurface } from "./TerminalSurface";
import { TerminalCommandSuggestion } from "./TerminalCommandSuggestion";
import { registerTerminalCheckpoint, takeTerminalCheckpoint } from "../runtime/terminalCheckpoint";
import { localTerminalSettings } from "../runtime/terminalRuntime";
import { sessionSuggestionHistory } from "../runtime/terminalSuggestionHistory";

interface TerminalPageProps {
  sessionId: string;
  active: boolean;
}

export function TerminalPage({ sessionId, active }: TerminalPageProps) {
  const suggestionHistory = useMemo(() => sessionSuggestionHistory(sessionId), [sessionId]);
  const session = useSsh((state) => state.sessions.find((item) => item.id === sessionId) ?? null);
  const disconnecting = useSsh((state) => state.disconnectingSessionIds.includes(sessionId));
  return (
    <TerminalPageView
      sessionId={sessionId}
      active={active}
      services={{
        native: isTauri(),
        session,
        disconnecting,
        settings: localTerminalSettings,
        io: api,
        suggestionHistory,
        events,
        disconnect: (id) => useSsh.getState().disconnect(id),
        openProcesses: (session) => useWorkspace.getState().openProcesses(session),
        openMonitor: (session) => useWorkspace.getState().openMonitor(session),
        openSftp: (session) => {
          useWorkspace.getState().openSftp(session);
        },
        openHistory: (session) => {
          useWorkspace.getState().openHistory(session);
        },
        updateFont: (monoFont) => useSettings.getState().update({ monoFont }),
        recordCommand: recordTerminalCommand,
        copy: copyText,
        dialogOpen: () => useDialogs.getState().dialog.kind !== "none",
        releaseOnFailure: true,
        checkpoints: { take: takeTerminalCheckpoint, register: registerTerminalCheckpoint },
      }}
    />
  );
}

/** Shared production renderer. A satellite supplies read-only data and scoped
 * services here; it never starts writable stores, SSH bootstrap or autoconnect. */
export function TerminalPageView({
  sessionId,
  active,
  services,
}: TerminalPageProps & { services: TerminalViewServices }) {
  const { t } = useTranslation();
  const serviceRef = useRef(services);
  useLayoutEffect(() => {
    serviceRef.current = services;
  }, [services]);
  const session = services.session;
  const disconnecting = services.disconnecting;
  const preferences = useSyncExternalStore(services.settings.subscribe, services.settings.read);
  const monoFont = preferences.monoFont;
  const recordTerminalHistory = preferences.recordTerminalHistory;
  const Surface = services.Surface ?? TerminalSurface;
  const activeRef = useRef(active);

  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const clipboardRef = useRef<{
    copy: () => void;
    copyAndClear: () => void;
    paste: () => void;
    invalidatePaste: () => void;
    selectAll: () => void;
    hasSelection: () => boolean;
    canPaste: () => boolean;
  } | null>(null);
  const [closed, setClosed] = useState(false);
  useLayoutEffect(() => {
    activeRef.current = active;
    // A round-trip to another tab can leave focus on the same DOM element.
    if (
      !active ||
      closed ||
      disconnecting ||
      services.closed ||
      services.staged ||
      !preferences.terminalEnhancedClipboard
    )
      clipboardRef.current?.invalidatePaste();
  }, [
    active,
    closed,
    disconnecting,
    services.closed,
    services.staged,
    preferences.terminalEnhancedClipboard,
  ]);
  const [bridge, setBridge] = useState<TerminalBridge | null>(null);
  useEffect(() => {
    bridge?.update({ hostId: session?.hostId ?? null, title: session?.title ?? "" });
  }, [bridge, session?.hostId, session?.title]);
  const captureRef = useRef<CommandCapture>({ text: "", escape: 0 });
  useEffect(() => {
    captureRef.current = { text: "", escape: 0 };
  }, [recordTerminalHistory]);
  const lastSize = useRef({ sessionId: "", cols: 0, rows: 0 });
  const requestedSize = useRef({ sessionId: "", cols: 0, rows: 0 });
  const checkpointingRef = useRef(false);
  const resizeRevision = useRef(0);
  const focus = useCallback(() => {
    if (
      !activeRef.current ||
      document.querySelector("[role='dialog']") ||
      serviceRef.current.dialogOpen()
    ) {
      return;
    }
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused.closest("input, select, button, [role='listbox']")
    ) {
      return;
    }
    terminalRef.current?.focus();
  }, []);

  const fit = useCallback(() => {
    if (checkpointingRef.current) return;
    const terminal = terminalRef.current;
    const addon = fitRef.current;
    const element = containerRef.current;
    if (!terminal || !addon || !element || element.clientWidth < 24 || element.clientHeight < 24) {
      return;
    }
    try {
      addon.fit();
    } catch {
      return;
    }
    const previous = lastSize.current;
    if (
      serviceRef.current.native &&
      (previous.sessionId !== sessionId ||
        previous.cols !== terminal.cols ||
        previous.rows !== terminal.rows) &&
      (requestedSize.current.sessionId !== sessionId ||
        requestedSize.current.cols !== terminal.cols ||
        requestedSize.current.rows !== terminal.rows)
    ) {
      const next = { sessionId, cols: terminal.cols, rows: terminal.rows };
      requestedSize.current = next;
      const revision = ++resizeRevision.current;
      void serviceRef.current.io
        .sshResize(sessionId, next.cols, next.rows)
        .then(() => {
          // Staged resize is intentionally rejected. Do not cache it as applied:
          // the committed destination must send its real geometry on activation.
          if (revision === resizeRevision.current && terminalRef.current === terminal)
            lastSize.current = next;
        })
        .catch(() => {
          if (revision === resizeRevision.current) requestedSize.current = previous;
        });
    }
  }, [sessionId]);

  const { instance, suggestions } = useTerminalSession({
    containerRef,
    sessionId,
    setBridge,
    serviceRef,
    setClosed,
    checkpointingRef,
    captureRef,
    terminalRef,
    fitRef,
    fit,
    activeRef,
    t,
    clipboardRef,
    focus,
  });

  useEffect(() => {
    if (active) {
      const frame = requestAnimationFrame(() => {
        fit();
        focus();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [active, fit, focus]);

  return (
    <div className="terminal-page">
      <header className="terminal-head">
        <StatusDot tone={closed ? "error" : "ok"} />
        <div className="terminal-head__text">
          <span className="terminal-head__title">{session?.title ?? t("nav.host")}</span>
          {session ? <span className="terminal-head__meta">{session.address}</span> : null}
        </div>
        <Select
          label={t("settings.monoFont")}
          className="terminal-font-select"
          value={preferences.fontSelections?.mono ? "custom" : monoFont}
          options={
            preferences.fontSelections?.mono
              ? [
                  {
                    value: "custom",
                    label:
                      preferences.fontSelections.mono.source === "system"
                        ? preferences.fontSelections.mono.family
                        : t("fonts.mono"),
                  },
                  ...MONO_FONT_OPTIONS,
                ]
              : MONO_FONT_OPTIONS
          }
          onChange={(value) => {
            if (value !== "custom") void services.updateFont(value as MonoFont);
          }}
        />
        <IconButton
          label={t("history.title")}
          data-tour="history"
          disabled={!session || closed}
          onClick={() => {
            if (session) {
              services.openHistory(session);
            }
          }}
        >
          <Clock size={15} />
        </IconButton>
        <IconButton
          label={t("sftp.title")}
          data-tour="files"
          disabled={!session || closed}
          onClick={() => {
            if (session) {
              services.openSftp(session);
            }
          }}
        >
          <FolderTree size={15} />
        </IconButton>
        <IconButton
          label={t("monitor.open")}
          data-tour="monitor"
          disabled={!session || closed}
          onClick={() => session && services.openMonitor(session)}
        >
          <Activity size={15} />
        </IconButton>
        <IconButton
          label={t("processes.title")}
          data-tour="processes"
          disabled={!session || closed}
          onClick={() => session && services.openProcesses(session)}
        >
          <List size={15} />
        </IconButton>
        <IconButton
          label={t("terminal.disconnect")}
          disabled={!session || closed || disconnecting}
          onClick={() => {
            void services.disconnect(sessionId);
          }}
        >
          <X size={15} />
        </IconButton>
      </header>
      <Surface
        bridge={bridge?.sessionId === sessionId ? bridge : null}
        visible={active}
        suspended={services.staged}
      >
        <div
          className="terminal-host"
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const actions = clipboardRef.current;
            if (!actions) {
              return;
            }
            const mode = serviceRef.current.settings.read().terminalRightClick;
            if (!event.shiftKey && mode !== "menu") {
              useContextMenu.getState().close();
              if (mode === "copyPaste" && actions.hasSelection()) actions.copyAndClear();
              else if (
                event.isTrusted ||
                !serviceRef.current.native ||
                !serviceRef.current.settings.read().terminalEnhancedClipboard
              )
                actions.paste();
              return;
            }
            useContextMenu.getState().open(event.clientX, event.clientY, [
              {
                label: t("terminal.copy"),
                disabled: !actions.hasSelection(),
                onSelect: actions.copy,
              },
              {
                label: t("terminal.paste"),
                disabled: !actions.canPaste(),
                onSelect: actions.paste,
              },
              {
                label: t("terminal.selectAll"),
                separatorBefore: true,
                onSelect: actions.selectAll,
              },
            ]);
          }}
        >
          <div className="terminal-surface" ref={containerRef}>
            {instance &&
              active &&
              services.native &&
              !services.staged &&
              !services.closed &&
              !closed &&
              !disconnecting &&
              preferences.terminalCommandSuggestions && (
                <TerminalCommandSuggestion
                  key={session?.hostId}
                  terminal={instance}
                  controlsRef={suggestions}
                  checkpointing={checkpointingRef}
                  hostId={session?.hostId ?? null}
                  history={services.suggestionHistory}
                />
              )}
          </div>
        </div>
      </Surface>
    </div>
  );
}

import { useTerminalSession } from "../runtime/useTerminalSession";
