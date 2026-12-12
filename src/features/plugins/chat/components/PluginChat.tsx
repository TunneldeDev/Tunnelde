import { Button, IconButton } from "@/components/ui/form/Button";
import { ConnectDialog } from "@/features/connect/ConnectDialog";
import type { Host, SshSession } from "@/lib/api/types";
import type { PluginChatDialog } from "@/lib/plugins/services/chatDialog";
import { chatSessionTitle, type PluginChatBlock } from "@/lib/plugins/services/pluginChat";
import { type ConfirmOptions } from "@/store/ui/dialogs";
import "@/features/plugins/chat/pluginChat.css";
import { ArrowDown, ChevronDown, History, Plus, Settings2 } from "lucide-react";
import { PluginChatApprovalDetail } from "./PluginChatApprovalDetail";
import { PluginChatComposer } from "./PluginChatComposer";
import { PluginChatConfigDialog } from "./PluginChatConfig";
import { PluginChatMessages } from "./PluginChatMessages";
import { PluginChatSessions } from "./PluginChatSessions";
import { PluginChatTasks } from "./PluginChatTasks";
import { PluginExecutionDialog } from "../../commands/components/PluginExecutionDialog";

export type ChatConfirmOptions = Omit<ConfirmOptions, "onConfirm">;
export interface ChatServices {
  render(
    locale: string | undefined,
    options?: { interactive?: boolean; signal?: AbortSignal },
  ): Promise<unknown>;
  run(command: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
  loadTargets(): Promise<{ sessions: SshSession[]; hosts: Host[] }>;
  confirm(options: ChatConfirmOptions): Promise<boolean>;
  openHost?(): void;
  connect?(host: Host, signal?: AbortSignal): Promise<SshSession | null>;
  pickFolder?(title: string): Promise<string | null>;
  pickExecutable?(title: string): Promise<string | null>;
  openDialog?(dialog: PluginChatDialog): Promise<unknown | null>;
}

export function PluginChat(props: {
  pluginId: string;
  viewId: string;
  block: PluginChatBlock;
  visible?: boolean;
  services?: ChatServices;
}) {
  const {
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
  } = usePluginChat(props);

  return (
    <section className={`plugin-chat plugin-chat--${presentation}`} aria-label={title}>
      {connecting ? (
        <ConnectDialog
          host={connecting.host}
          after="background"
          onClose={() => setConnecting(null)}
          onConnected={(session) => {
            setConnecting(null);
            // A delayed handshake must never retarget another conversation/model.
            if (
              current.current.activeSessionId !== connecting.sessionId ||
              current.current.modelId !== connecting.modelId
            )
              return;
            void command(block.commands.target, {
              targetId: session.id,
              sessionId: connecting.sessionId,
              modelId: connecting.modelId,
            });
          }}
        />
      ) : null}
      {executionOpen ? (
        <PluginExecutionDialog
          targetId={executionOpen}
          targetName={
            targets.find((item) => item.id === executionOpen)?.title ||
            (executionOpen !== "local" ? block.execution?.title : null) ||
            (executionOpen !== "local" ? t("pluginChat.remoteExecution") : null) ||
            t("pluginChat.localExecution")
          }
          execution={
            block.execution?.sessionId === executionOpen ||
            (executionOpen === "local" && block.execution?.kind === "local")
              ? block.execution
              : undefined
          }
          apiAssistant={presentation === "copilot"}
          busy={!!busy}
          error={error}
          onClose={() => setExecutionOpen(null)}
          pickFolder={services?.pickFolder}
          onSave={async (input) => {
            const ok = await command(block.commands.target, {
              ...input,
              targetId: executionOpen,
              modelId: block.modelId,
            });
            if (ok) setExecutionOpen(null);
          }}
        />
      ) : null}
      {presentation === "claude" || presentation === "pi" ? (
        <div className="plugin-chat__brand-header">
          <BrandIcon size={18} aria-hidden="true" />
          <strong>{title}</strong>
        </div>
      ) : null}
      <div className="plugin-chat__toolbar">
        <button
          type="button"
          className="plugin-chat__session"
          aria-label={t("pluginChat.session")}
          aria-haspopup="dialog"
          aria-expanded={historyOpen}
          title={t("pluginChat.sessionHistory")}
          disabled={!!busy || !block.commands.session}
          onClick={() => {
            setError(null);
            setHistoryOpen(true);
          }}
        >
          <History size={14} aria-hidden="true" />
          <span>
            {chatSessionTitle(
              block.sessions.find((item) => item.id === block.activeSessionId),
              t("pluginChat.untitled"),
            )}
          </span>
          <ChevronDown size={12} aria-hidden="true" />
        </button>
        {block.commands.session ? (
          <>
            <IconButton
              label={t("pluginChat.newSession")}
              disabled={!!busy}
              onClick={() => void command(block.commands.session, { action: "new" })}
            >
              <Plus size={14} />
            </IconButton>
          </>
        ) : null}
        {block.commands.configure ? (
          <IconButton
            label={configureLabel}
            disabled={!!busy || active || preparing}
            onClick={openConfig}
          >
            <Settings2 size={14} />
          </IconButton>
        ) : null}
      </div>
      <div
        className="plugin-chat__messages"
        ref={viewport}
        role="log"
        aria-label={t("pluginChat.messages")}
        aria-live="off"
        onScroll={() => {
          const target = viewport.current!;
          nearBottomRef.current = target.scrollHeight - target.scrollTop - target.clientHeight < 72;
          setAtBottom(nearBottomRef.current);
        }}
      >
        {presentation === "codex" &&
        !messages.length &&
        block.commands.session &&
        block.sessions.some((item) => item.id !== block.activeSessionId) ? (
          <section className="plugin-chat__recents" aria-label={t("pluginChat.recentSessions")}>
            <h3>{t("pluginChat.recentSessions")}</h3>
            {block.sessions
              .filter((item) => item.id !== block.activeSessionId)
              .slice(0, 3)
              .map((item) => (
                <button
                  type="button"
                  key={item.id}
                  disabled={!!busy || active || preparing}
                  onClick={() => chooseSession(item.id)}
                >
                  <History size={13} aria-hidden="true" />
                  <span>{chatSessionTitle(item, t("pluginChat.untitled"))}</span>
                </button>
              ))}
          </section>
        ) : null}
        {!messages.length && !block.approvals.length && !block.tasks.length ? (
          <div className="plugin-chat__empty">
            <span className="plugin-chat__brand-mark" aria-hidden="true">
              <BrandIcon size={32} strokeWidth={1.5} />
            </span>
            <h2>{title}</h2>
            <p>
              {block.configured
                ? t("pluginChat.emptyPrompt")
                : presentation !== "copilot"
                  ? t("pluginChat.setupNamed", { name: title })
                  : t("pluginChat.setupHint")}
            </p>
            {!block.configured && block.commands.configure ? (
              <Button size="sm" onClick={openConfig}>
                {configureLabel}
              </Button>
            ) : null}
          </div>
        ) : null}
        <PluginChatMessages messages={messages} title={title} active={active} />
        {block.approvals.map((approval) => (
          <article
            className="plugin-chat__approval"
            key={approval.id}
            aria-label={t("pluginChat.approval")}
          >
            <strong>{approval.title || approval.tool}</strong>
            <small>
              {approval.tool}
              {approval.risk ? ` · ${approval.risk}` : ""}
            </small>
            <PluginChatApprovalDetail detail={approval.detail} />
            {approval.command ? <pre tabIndex={0}>{approval.command}</pre> : null}
            <div className="plugin-chat__actions">
              <Button
                size="sm"
                disabled={!!busy || !block.commands.approve}
                onClick={() =>
                  void command(block.commands.approve, { requestId: approval.id, decision: "deny" })
                }
              >
                {t("pluginChat.deny")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!!busy || !block.commands.approve}
                onClick={() =>
                  void command(block.commands.approve, {
                    requestId: approval.id,
                    decision: "allow",
                  })
                }
              >
                {t("pluginChat.allowOnce")}
              </Button>
            </div>
          </article>
        ))}
        <PluginChatTasks
          key={`${pluginId}:${viewId}:${block.activeSessionId}`}
          tasks={block.tasks}
          currentRunId={block.run?.id}
          disabled={!!busy || active || preparing}
          onRecover={
            block.commands.recover && !active && !preparing
              ? (task, action) => {
                  void command(block.commands.recover, {
                    taskId: task.id,
                    taskRunId: task.runId,
                    action,
                  });
                }
              : undefined
          }
        />
        {block.run?.status === "interrupted" &&
        block.commands.recover &&
        !block.tasks.some((task) => task.recoverable) ? (
          <article className="plugin-chat__task">
            <strong>{t("pluginChat.taskStates.interrupted")}</strong>
            <p className="settings-hint">{t("pluginChat.recoveryHint")}</p>
            <Button
              size="sm"
              disabled={!!busy}
              onClick={() => void command(block.commands.recover, { action: "resume" })}
            >
              {t("pluginChat.resumeTask")}
            </Button>
          </article>
        ) : null}
      </div>
      {!atBottom ? (
        <Button
          size="sm"
          className="plugin-chat__latest"
          variant="ghost"
          leading={<ArrowDown size={12} />}
          onClick={() => {
            nearBottomRef.current = true;
            setAtBottom(true);
            if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
          }}
        >
          {t("pluginChat.latest")}
        </Button>
      ) : null}
      {block.notice || readOnlyUnavailable ? (
        <p className="plugin-chat__notice" role="status">
          {readOnlyUnavailable ? t("pluginChat.readOnlyUnavailable") : block.notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="panel__error">
          {error}
        </p>
      ) : null}
      {streamFailed ? (
        <Button
          size="sm"
          disabled={!!busy}
          onClick={() => {
            setError(null);
            setStreamFailed(false);
            setStreamAttempt((attempt) => attempt + 1);
          }}
        >
          {t("common.retry")}
        </Button>
      ) : null}
      {block.commands.prepare && !agentReady && !active ? (
        <section
          className="plugin-chat__initialization"
          aria-label={t("pluginChat.initialization")}
        >
          <p role={block.readiness?.status === "error" ? "alert" : "status"}>
            {preparing
              ? t("pluginChat.initializing")
              : t("pluginChat.initializeHint", { location })}
          </p>
          {block.readiness?.status === "error" && block.readiness.detail ? (
            <small>{block.readiness.detail}</small>
          ) : null}
          {remoteSession && block.commands.install ? (
            <Button
              size="sm"
              disabled={!!busy || preparing || !block.configured}
              onClick={() => void command(block.commands.install, { modelId: block.modelId })}
            >
              {t("pluginChat.installInitialize")}
            </Button>
          ) : null}
        </section>
      ) : null}
      <PluginChatComposer
        block={block}
        title={title}
        presentation={presentation}
        BrandIcon={BrandIcon}
        location={location}
        locationDetail={locationDetail}
        remoteSession={remoteSession}
        targets={targets}
        connectableHosts={connectableHosts}
        canOpenHost={!services || !!services.openHost}
        active={active}
        preparing={preparing}
        busy={!!busy}
        agentReady={agentReady}
        readOnlyUnavailable={readOnlyUnavailable}
        selectedProtocol={profile?.protocol || primaryProtocol || undefined}
        configureLabel={configureLabel}
        draft={draft}
        updateDraft={(value) =>
          setDrafts((previous) => ({ ...previous, [block.activeSessionId]: value }))
        }
        selectModel={(modelId) => update((previous) => ({ ...previous, modelId }))}
        setMode={setMode}
        command={command}
        connectHost={connectHost}
        openHost={openHost}
        openExecution={openExecution}
        openConfig={openConfig}
        send={send}
      />
      {historyOpen ? (
        <PluginChatSessions
          sessions={block.sessions}
          activeId={block.activeSessionId}
          activeRunning={active || preparing}
          suspended={appDialogOpen}
          busy={!!busy}
          error={error}
          onClose={() => setHistoryOpen(false)}
          onAction={(action, sessionId, title) =>
            command(block.commands.session, {
              action,
              sessionId,
              ...(title !== undefined ? { title } : {}),
            })
          }
        />
      ) : null}
      {configOpen && !appDialogOpen ? (
        <PluginChatConfigDialog
          config={block.config}
          title={block.title}
          profilePolicy={block.profilePolicy}
          managedTargets={!!block.commands.target}
          busy={!!busy}
          error={error}
          sessions={sshSessions}
          pickExecutable={services?.pickExecutable}
          pickFolder={services?.pickFolder}
          onClose={() => {
            setConfigOpen(false);
            setError(null);
          }}
          onSave={(config) => command(block.commands.configure, { config })}
        />
      ) : null}
    </section>
  );
}

import { usePluginChat } from "../runtime/usePluginChat";
