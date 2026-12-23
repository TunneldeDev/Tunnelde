import { openHostEditor } from "@/store/workspace/hostEditor";
import { presentError } from "@/lib/api/errors";
import { api, events, isTauri } from "@/lib/api/ipc";
import type { Host, SshSession } from "@/lib/api/types";
import type { PluginChatDialog } from "@/lib/plugins/services/chatDialog";
import { isPluginInvocationCancelled, withPluginInvocation } from "@/lib/plugins/commands/runtime";
import {
  applyChatEvent,
  chatRecord,
  normalizeChatBlock,
  type PluginChatBlock,
} from "@/lib/plugins/services/pluginChat";
import { PLUGIN_INPUT_MAX_BYTES } from "@/lib/plugins/workspace/pluginView";
import { renderPluginView } from "@/lib/plugins/views/render";
import { useBackgroundGuard, useViewState } from "@/lib/session/workspace/viewState";
import { useDialogs } from "@/store/ui/dialogs";
import { useHosts } from "@/store/hosts/hosts";
import { usePlugins } from "@/store/plugins";
import {
  authorizePluginAction,
  reportPluginExecutionFailure,
} from "@/store/plugins/pluginSecurity";
import { useSsh } from "@/store/session/ssh";
import "@/features/plugins/chat/pluginChat.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChatConfirmOptions, ChatServices } from "../components/PluginChat";
export function usePluginChat({
  pluginId,
  viewId,
  block: initial,
  visible = true,
  services,
}: {
  pluginId: string;
  viewId: string;
  block: PluginChatBlock;
  visible?: boolean;
  services?: ChatServices;
}) {
  const { t, i18n } = useTranslation();
  const [block, setBlock] = useState(initial);
  const current = useRef(block);
  const viewVisible = useRef(visible);

  useLayoutEffect(() => {
    viewVisible.current = visible;
    // Keep the event subscription alive while hidden, then publish the latest
    // snapshot once on reveal without remounting drafts or restarting the agent.
    if (visible) setBlock(current.current);
  }, [visible]);
  const [drafts, setDrafts] = useViewState<Record<string, string>>(
    `chat:${pluginId}:${viewId}:${initial.id}`,
    {},
  );
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef(false);
  const invocation = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streamFailed, setStreamFailed] = useState(false);
  const [streamAttempt, setStreamAttempt] = useState(0);
  const [configOpen, setConfigOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [executionOpen, setExecutionOpen] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<{
    host: Host;
    modelId: string;
    sessionId: string;
  } | null>(null);

  useBackgroundGuard(
    busy !== null || configOpen || executionOpen !== null || historyOpen || connecting !== null,
  );
  const storeSessions = useSsh((state) => state.sessions);
  const storeHosts = useHosts((state) => state.hosts);
  const [nativeTargets, setNativeTargets] = useState<{
    sessions: SshSession[];
    hosts: Host[];
  } | null>(null);

  useEffect(() => {
    if (!services) return;
    let alive = true;
    void services.loadTargets().then(
      (targets) => {
        if (alive) setNativeTargets(targets);
      },
      (cause) => {
        if (alive) setError(presentError(cause));
      },
    );
    return () => {
      alive = false;
    };
  }, [services]);
  const sshSessions = services ? (nativeTargets?.sessions ?? []) : storeSessions;
  const hosts = services ? (nativeTargets?.hosts ?? []) : storeHosts;
  const [atBottom, setAtBottom] = useState(true);
  const viewport = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const visibleSession = useRef(initial.activeSessionId);
  const lifetime = useRef(0);
  const generation = useRef(-1);
  const subscription = useRef<Promise<void>>(Promise.resolve());
  const appDialogOpen = useDialogs((state) => state.dialog.kind !== "none");
  const confirmAction = useCallback(
    (options: ChatConfirmOptions, action: () => void | Promise<void>) => {
      if (services) {
        void services.confirm(options).then((accepted) => {
          if (accepted) void action();
        });
        return;
      }
      useDialogs.getState().confirm({ ...options, onConfirm: action });
    },
    [services],
  );
  const openHost = useCallback(() => {
    if (services) services.openHost?.();
    else openHostEditor();
  }, [services]);
  const update = (next: PluginChatBlock | ((previous: PluginChatBlock) => PluginChatBlock)) => {
    const value = typeof next === "function" ? next(current.current) : next;
    current.current = value;
    if (viewVisible.current) setBlock(value);
  };

  useEffect(() => {
    // Refreshes must not replace streaming output with an older render snapshot.
    const previous = current.current;
    if (
      initial.activeSessionId !== previous.activeSessionId ||
      initial.run?.id !== previous.run?.id ||
      (initial.run?.seq ?? 0) >= (previous.run?.seq ?? 0)
    ) {
      current.current = initial;
      if (viewVisible.current) setBlock(initial);
    }
  }, [initial]);

  useEffect(() => {
    const token = ++lifetime.current;
    let release: (() => void) | undefined;
    let disposed = false;
    if (isTauri()) {
      subscription.current = events
        .onPluginEvent((event) => {
          if (
            disposed ||
            event.pluginId !== pluginId ||
            event.event !== "chat" ||
            event.generation < generation.current
          )
            return;
          generation.current = event.generation;
          const value = applyChatEvent(current.current, viewId, event.payload);
          if (value !== current.current) {
            current.current = value;
            if (viewVisible.current) setBlock(value);
          }
        })
        .then((unlisten) => {
          if (disposed) unlisten();
          else release = unlisten;
        });
      // Keep a visible, retryable error; never start a stream without its listener.
      void subscription.current.catch((cause) => {
        if (!disposed) {
          setError(presentError(cause));
          setStreamFailed(true);
        }
      });
    }
    return () => {
      disposed = true;
      lifetime.current = token + 1;
      invocation.current?.abort();
      release?.();
    };
  }, [pluginId, viewId, services, streamAttempt]);

  useEffect(() => {
    if (!visible) return;
    if (visibleSession.current !== block.activeSessionId) {
      visibleSession.current = block.activeSessionId;
      nearBottomRef.current = true;
      setAtBottom(true);
    }
    if (nearBottomRef.current && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [visible, block.activeSessionId, block.messages, block.approvals, block.tasks]);
  const active = block.run?.status === "running" || block.run?.status === "waiting";
  const preparing = block.readiness?.status === "checking";

  useEffect(() => {
    if (!visible || !preparing || !isTauri()) return;
    let disposed = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const result = chatRecord(
          await (services
            ? services.render(i18n.resolvedLanguage ?? i18n.language, {
                signal: controller.signal,
              })
            : renderPluginView(pluginId, viewId, i18n.resolvedLanguage ?? i18n.language, {
                signal: controller.signal,
              })),
        );
        const candidate = Array.isArray(result.blocks)
          ? result.blocks.find((item) => chatRecord(item).id === current.current.id)
          : null;
        const next = normalizeChatBlock(candidate);
        const previous = current.current;
        if (
          !disposed &&
          previous.readiness?.status === "checking" &&
          next &&
          next.activeSessionId === previous.activeSessionId &&
          next.modelId === previous.modelId &&
          next.mode === previous.mode &&
          next.execution?.kind === previous.execution?.kind &&
          next.execution?.sessionId === previous.execution?.sessionId &&
          next.execution?.hostId === previous.execution?.hostId &&
          next.execution?.cwd === previous.execution?.cwd
        ) {
          current.current = next;
          if (viewVisible.current) setBlock(next);
        }
      } catch (cause) {
        if (isPluginInvocationCancelled(cause)) controller.abort();
        // The event stream remains primary; a temporary refresh error is retryable.
      } finally {
        if (!disposed && !controller.signal.aborted) timer = setTimeout(() => void refresh(), 2000);
      }
    };
    // Read-only fallback for a missing final snapshot; never launches an agent.
    timer = setTimeout(() => void refresh(), 2000);
    return () => {
      disposed = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [visible, preparing, pluginId, viewId, services, i18n.resolvedLanguage, i18n.language]);
  const {
    targets,
    presentation,
    draft,
    agentReady,
    readOnlyUnavailable,
    messages,
    title,
    primaryProtocol,
    BrandIcon,
    configureLabel,
    profile,
    remoteSession,
    connectableHosts,
    location,
    locationDetail,
  } = chatPresentation({ block, active, drafts, t, sshSessions, hosts });
  const commandInput = (name: string, input: Record<string, unknown>) => ({
    sessionId: current.current.activeSessionId,
    runId: current.current.run?.id ?? null,
    ...([
      current.current.commands.target,
      current.current.commands.prepare,
      current.current.commands.install,
    ].includes(name)
      ? { mode: current.current.mode }
      : {}),
    ...input,
    _locale: i18n.resolvedLanguage ?? i18n.language,
  });
  const applyResult = (
    result: Record<string, unknown>,
    name: string | undefined,
    input: Record<string, unknown>,
  ) => {
    const next = normalizeChatBlock(result.block ?? (result.type === "chat" ? result : null));
    if (!next) return;
    const previous = current.current;
    if (name === previous.commands.target && previous.activeSessionId !== next.activeSessionId) {
      setDrafts((saved) => ({
        ...saved,
        [next.activeSessionId]: saved[previous.activeSessionId] || "",
      }));
    }
    if (
      previous.activeSessionId !== next.activeSessionId ||
      previous.run?.id !== next.run?.id ||
      (next.run?.seq ?? 0) >= (previous.run?.seq ?? 0)
    )
      update(
        name === previous.commands.session &&
          ["rename", "delete"].includes(String(input.action)) &&
          previous.activeSessionId === next.activeSessionId
          ? { ...next, modelId: previous.modelId, mode: previous.mode }
          : next,
      );
  };
  const runDialog = async (dialog: PluginChatDialog): Promise<boolean> => {
    if (!services?.openDialog || pending.current) return false;
    pending.current = true;
    const controller = new AbortController();
    invocation.current = controller;
    const token = lifetime.current;
    setBusy(dialog.command);
    setError(null);
    try {
      await subscription.current;
      if (lifetime.current !== token) return false;
      const payload = await services.openDialog(dialog);
      if (!payload || lifetime.current !== token) return false;
      applyResult(chatRecord(payload), dialog.command, dialog.commandInput);
      return true;
    } catch (cause) {
      if (
        isPluginInvocationCancelled(cause) ||
        (cause instanceof Error &&
          ["plugin.permissionDenied", "plugin.invocation.cancelled"].includes(cause.message))
      )
        return false;
      reportPluginExecutionFailure(cause);
      if (lifetime.current === token) setError(presentError(cause));
      return false;
    } finally {
      if (invocation.current === controller) {
        invocation.current = null;
        pending.current = false;
        setBusy(null);
      }
    }
  };
  const openConfig = () => {
    setError(null);
    if (services?.openDialog && block.commands.configure) {
      void runDialog({
        kind: "config",
        pluginId,
        viewId,
        title: block.title,
        config: block.config,
        profilePolicy: block.profilePolicy,
        managedTargets: !!block.commands.target,
        command: block.commands.configure,
        commandInput: commandInput(block.commands.configure, {}),
      });
      return;
    }
    setConfigOpen(true);
  };
  const openExecution = (targetId: string) => {
    setError(null);
    const targetName =
      targets.find((item) => item.id === targetId)?.title ||
      (targetId !== "local" ? block.execution?.title : null) ||
      (targetId !== "local" ? t("pluginChat.remoteExecution") : null) ||
      t("pluginChat.localExecution");
    const execution =
      block.execution?.sessionId === targetId ||
      (targetId === "local" && block.execution?.kind === "local")
        ? block.execution
        : undefined;
    if (services?.openDialog && block.commands.target) {
      void runDialog({
        kind: "execution",
        pluginId,
        viewId,
        targetId,
        targetName,
        execution,
        apiAssistant: presentation === "copilot",
        command: block.commands.target,
        commandInput: commandInput(block.commands.target, {
          targetId,
          modelId: block.modelId,
        }),
      });
      return;
    }
    setExecutionOpen(targetId);
  };
  const command = async (
    name: string | undefined,
    input: Record<string, unknown>,
    prepare?: () => void,
  ): Promise<boolean> => {
    if (!name || pending.current) return false;
    pending.current = true;
    const controller = new AbortController();
    invocation.current = controller;
    const token = lifetime.current;
    setBusy(name);
    setError(null);
    try {
      if (new TextEncoder().encode(JSON.stringify(input)).length > PLUGIN_INPUT_MAX_BYTES)
        throw new Error(t("pluginView.inputTooLarge"));
      const payload = commandInput(name, input);
      if (services) {
        await subscription.current;
        if (lifetime.current !== token) return false;
        prepare?.();
      }
      const result = chatRecord(
        services
          ? await services.run(name, payload, controller.signal)
          : await withPluginInvocation(
              usePlugins.getState().items.find((item) => item.id === pluginId),
              async (plugin, signal, check) => {
                if (isTauri() && !(await authorizePluginAction(pluginId, signal)))
                  throw new Error("plugin.permissionDenied");
                check();
                await subscription.current;
                check();
                if (lifetime.current !== token) throw new Error("plugin.invocation.cancelled");
                prepare?.();
                check();
                return api.pluginRun(pluginId, name, payload, plugin.runtimeId ?? "");
              },
              controller.signal,
            ),
      );
      if (lifetime.current !== token) return false;
      applyResult(result, name, input);
      return true;
    } catch (cause) {
      if (
        isPluginInvocationCancelled(cause) ||
        (cause instanceof Error &&
          ["plugin.permissionDenied", "plugin.invocation.cancelled"].includes(cause.message))
      )
        return false;
      reportPluginExecutionFailure(cause);
      if (lifetime.current === token) setError(presentError(cause));
      return false;
    } finally {
      if (invocation.current === controller) {
        invocation.current = null;
        pending.current = false;
        setBusy(null);
      }
    }
  };
  const connectHost = async (host: Host) => {
    setError(null);
    if (!services?.connect) {
      setConnecting({
        host,
        modelId: block.modelId,
        sessionId: block.activeSessionId,
      });
      return;
    }
    const sessionId = current.current.activeSessionId;
    const modelId = current.current.modelId;
    try {
      const session = await services.connect(host);
      if (
        !session ||
        current.current.activeSessionId !== sessionId ||
        current.current.modelId !== modelId
      )
        return;
      await command(block.commands.target, {
        targetId: session.id,
        sessionId,
        modelId,
      });
    } catch (cause) {
      setError(presentError(cause));
    }
  };
  const send = async () => {
    const message = draft.trim();
    if (!message || active || preparing || !agentReady || !block.configured || readOnlyUnavailable)
      return;
    if (new TextEncoder().encode(message).length > PLUGIN_INPUT_MAX_BYTES / 2) {
      setError(t("pluginView.inputTooLarge"));
      return;
    }
    const runId = crypto.randomUUID(),
      sessionId = block.activeSessionId;
    let dispatched = false;
    const ok = await command(
      block.commands.send,
      { message, runId, mode: block.mode, modelId: block.modelId },
      () => {
        dispatched = true;
        update((previous) => ({
          ...previous,
          messages: [...previous.messages, { id: `user:${runId}`, role: "user", content: message }],
          run: { id: runId, status: "running", seq: 0 },
          approvals: [],
        }));
        setDrafts((previous) => ({ ...previous, [sessionId]: "" }));
        nearBottomRef.current = true;
        setAtBottom(true);
      },
    );
    if (!ok && dispatched) {
      update((previous) =>
        previous.run?.id === runId
          ? { ...previous, run: { ...previous.run, status: "failed" } }
          : previous,
      );
      setDrafts((previous) => ({ ...previous, [sessionId]: previous[sessionId] || message }));
    }
  };
  const setMode = (mode: typeof block.mode) => {
    if (mode === "full" && block.mode !== "full") {
      if (!services && useDialogs.getState().dialog.kind !== "none") return;
      confirmAction(
        {
          title: t("pluginChat.fullTitle"),
          body: t("pluginChat.fullConfirm"),
          confirmLabel: t("pluginChat.enableFull"),
          danger: true,
        },
        () => update((previous) => ({ ...previous, mode })),
      );
    } else update((previous) => ({ ...previous, mode }));
  };
  const chooseSession = (sessionId: string) => {
    void command(block.commands.session, { action: "select", sessionId });
  };
  return {
    pluginId,
    viewId,
    services,
    t,
    block,
    current,
    setDrafts,
    busy,
    error,
    setError,
    streamFailed,
    setStreamFailed,
    setStreamAttempt,
    configOpen,
    setConfigOpen,
    historyOpen,
    setHistoryOpen,
    executionOpen,
    setExecutionOpen,
    connecting,
    setConnecting,
    sshSessions,
    atBottom,
    setAtBottom,
    viewport,
    nearBottomRef,
    appDialogOpen,
    openHost,
    update,
    active,
    preparing,
    messages,
    draft,
    title,
    primaryProtocol,
    presentation,
    BrandIcon,
    configureLabel,
    profile,
    agentReady,
    readOnlyUnavailable,
    remoteSession,
    targets,
    connectableHosts,
    location,
    locationDetail,
    openConfig,
    openExecution,
    command,
    connectHost,
    send,
    setMode,
    chooseSession,
  };
}

import { chatPresentation } from "./chatPresentation";
