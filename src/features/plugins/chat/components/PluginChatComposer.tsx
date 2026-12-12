import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckCheck,
  ChevronDown,
  CircleHelp,
  Laptop,
  Plus,
  Send,
  Server,
  Settings2,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  type LucideIcon,
} from "lucide-react";
import { Button, IconButton } from "@/components/ui/form/Button";
import { Textarea } from "@/components/ui/form/Field";
import { Menu } from "@/components/ui/overlay/Menu";
import { CHAT_MODES, type PluginChatBlock } from "@/lib/plugins/services/pluginChat";
import type { chatTargets } from "@/lib/plugins/services/chatTargets";
import type { Host } from "@/lib/api/types";
import { hostSubtitle } from "@/lib/text/format";

export function unsupportedReadOnly(protocol: string | undefined) {
  return protocol === "claude-code" || protocol === "pi";
}

interface Props {
  block: PluginChatBlock;
  title: string;
  presentation: "claude" | "codex" | "pi" | "copilot";
  BrandIcon: LucideIcon;
  location: string;
  locationDetail: string | undefined;
  remoteSession: string | undefined;
  targets: ReturnType<typeof chatTargets>;
  connectableHosts: Host[];
  canOpenHost: boolean;
  active: boolean;
  preparing: boolean;
  busy: boolean;
  agentReady: boolean;
  readOnlyUnavailable: boolean;
  selectedProtocol: string | undefined;
  configureLabel: string;
  draft: string;
  updateDraft(value: string): void;
  selectModel(id: string): void;
  setMode(mode: PluginChatBlock["mode"]): void;
  command(name: string | undefined, input: Record<string, unknown>): Promise<boolean>;
  connectHost(host: Host): Promise<void>;
  openHost(): void;
  openExecution(id: string): void;
  openConfig(): void;
  send(): Promise<void>;
}

export function PluginChatComposer({
  block,
  title,
  presentation,
  BrandIcon,
  location,
  locationDetail,
  remoteSession,
  targets,
  connectableHosts,
  canOpenHost,
  active,
  preparing,
  busy,
  agentReady,
  readOnlyUnavailable,
  selectedProtocol,
  configureLabel,
  draft,
  updateDraft,
  selectModel,
  setMode,
  command,
  connectHost,
  openHost,
  openExecution,
  openConfig,
  send,
}: Props) {
  const { t } = useTranslation();
  const inputId = useId();
  const executionProfiles =
    block.config?.profiles.filter(
      (item) =>
        !block.profilePolicy || block.profilePolicy.primaryProtocols.includes(item.protocol),
    ) ?? [];
  const modeIcons = {
    ask: <CircleHelp size={13} />,
    approve: <CheckCheck size={13} />,
    full: <ShieldOff size={13} />,
    readOnly: <ShieldCheck size={13} />,
  };
  const modelPicker = (
    <Menu
      label={t("pluginChat.model")}
      className="plugin-chat__model"
      menuClassName="plugin-chat__model-menu"
      disabled={busy || active || preparing || !block.models.length}
      trigger={
        <>
          <Sparkles size={13} aria-hidden="true" />
          <span className="plugin-chat__control-label">
            {block.models.find((item) => item.id === block.modelId)?.label ||
              t("pluginChat.chooseProfile")}
          </span>
          <ChevronDown size={11} aria-hidden="true" />
        </>
      }
      items={block.models.map((item) => ({
        label: item.label,
        checked: item.id === block.modelId,
        disabled:
          block.mode === "readOnly" &&
          unsupportedReadOnly(
            block.config?.profiles.find((entry) => entry.id === item.id)?.protocol,
          ),
        onSelect: () => selectModel(item.id),
      }))}
    />
  );
  const permissionPicker = (
    <Menu
      label={t("pluginChat.mode")}
      className={`plugin-chat__mode${block.mode === "full" ? " is-full" : ""}`}
      menuClassName="plugin-chat__permissions-menu"
      disabled={busy || active || preparing}
      trigger={
        <>
          {modeIcons[block.mode]}
          <span className="plugin-chat__control-label">{t(`pluginChat.modes.${block.mode}`)}</span>
          <ChevronDown size={11} aria-hidden="true" />
        </>
      }
      items={CHAT_MODES.map((mode) => ({
        label: t(`pluginChat.modes.${mode}`),
        description:
          mode === "readOnly" && unsupportedReadOnly(selectedProtocol)
            ? t("pluginChat.readOnlyUnavailable")
            : t(`pluginChat.modeHints.${mode}`),
        disabled: mode === "readOnly" && unsupportedReadOnly(selectedProtocol),
        checked: mode === block.mode,
        icon: modeIcons[mode],
        onSelect: () => setMode(mode),
      }))}
    />
  );
  const locationControl = (
    <Menu
      className="plugin-chat__location"
      menuClassName="plugin-chat__location-menu"
      label={t("pluginChat.executionLocation")}
      disabled={
        busy || active || preparing || (!executionProfiles.length && !block.commands.configure)
      }
      trigger={
        <>
          {remoteSession ? <Server size={13} /> : <Laptop size={13} />}
          <span className="plugin-chat__control-label">{location}</span>
          <ChevronDown size={11} aria-hidden="true" />
        </>
      }
      items={[
        ...(block.commands.target
          ? [
              {
                label: t("pluginChat.localExecution"),
                icon: <Laptop size={13} />,
                checked: !remoteSession,
                onSelect: () => {
                  if (block.execution?.kind === "local") return;
                  void command(block.commands.target, {
                    targetId: "local",
                    modelId: block.modelId,
                  });
                },
              },
              ...targets.map((item) => ({
                label: item.title || item.address,
                description: item.address,
                icon: <Server size={13} />,
                checked: remoteSession === item.id,
                onSelect: () => {
                  if (remoteSession === item.id) return;
                  void command(block.commands.target, {
                    targetId: item.id,
                    modelId: block.modelId,
                  });
                },
              })),
              ...connectableHosts.map((host, index) => ({
                label: t("pluginChat.connectHost", { name: host.name }),
                description: hostSubtitle(host.username, host.host, host.port),
                icon: <Server size={13} />,
                separatorBefore: index === 0,
                disabled: !block.modelId,
                onSelect: () => void connectHost(host),
              })),
              ...(canOpenHost
                ? [
                    {
                      label: t("sidebar.newHost"),
                      icon: <Plus size={13} />,
                      separatorBefore: true,
                      onSelect: openHost,
                    },
                  ]
                : []),
              {
                label: t("pluginChat.executionSettings"),
                separatorBefore: true,
                icon: <Settings2 size={13} />,
                onSelect: () => openExecution(remoteSession || "local"),
              },
            ]
          : executionProfiles.map((item) => {
              const remote = item.remote?.sessionId || item.sessionId;
              return {
                label: `${t(remote ? "pluginChat.remoteExecution" : "pluginChat.localExecution")} · ${item.name || item.model || item.id}`,
                description: remote
                  ? [remote, item.remote?.directory || item.cwd].filter(Boolean).join(" · ")
                  : item.cwd || undefined,
                checked: item.id === block.modelId,
                disabled: block.mode === "readOnly" && unsupportedReadOnly(item.protocol),
                icon: remote ? <Server size={13} /> : <Laptop size={13} />,
                onSelect: () => selectModel(item.id),
              };
            })),
        ...(!block.commands.target && !executionProfiles.length && block.commands.configure
          ? [
              {
                label: configureLabel,
                icon: <Settings2 size={13} />,
                separatorBefore: !!block.commands.target || executionProfiles.length > 0,
                onSelect: openConfig,
              },
            ]
          : []),
      ]}
    />
  );
  return (
    <form
      className="plugin-chat__composer"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label className="sr-only" htmlFor={inputId}>
        {t("pluginChat.message")}
      </label>
      {presentation === "codex" ? (
        <div className="plugin-chat__location-bar">
          {locationControl}
          <span title={locationDetail}>{locationDetail}</span>
        </div>
      ) : null}
      <div className="plugin-chat__input-card">
        <Textarea
          id={inputId}
          aria-label={t("pluginChat.message")}
          placeholder={
            block.title
              ? t("pluginChat.placeholderNamed", { name: block.title })
              : t("pluginChat.placeholder")
          }
          value={draft}
          rows={3}
          disabled={!block.configured}
          onChange={(event) => updateDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!active && !busy) void send();
            }
          }}
        />
        <div className="plugin-chat__composer-foot">
          {presentation === "codex" ? permissionPicker : modelPicker}
          {presentation === "copilot" || presentation === "pi" ? locationControl : null}
          {presentation === "claude" ? permissionPicker : null}
          {presentation === "codex" ? modelPicker : null}
          {active || preparing ? (
            <IconButton
              className="plugin-chat__send is-stopping"
              label={preparing ? t("pluginChat.cancelInitialization") : t("pluginChat.stop")}
              disabled={busy}
              onClick={() => void command(block.commands.stop, {})}
            >
              <Square size={13} fill="currentColor" />
            </IconButton>
          ) : !block.configured || !agentReady ? (
            <Button
              className="plugin-chat__initialize"
              size="sm"
              disabled={busy || preparing}
              onClick={() => {
                if (!block.configured) openConfig();
                else void command(block.commands.prepare, { modelId: block.modelId });
              }}
            >
              {preparing
                ? t("pluginChat.initializing")
                : block.configured
                  ? t("pluginChat.initialize")
                  : t("pluginChat.configure")}
            </Button>
          ) : (
            <IconButton
              className="plugin-chat__send"
              label={t("pluginChat.send")}
              type="submit"
              disabled={busy || !draft.trim() || !block.configured || readOnlyUnavailable}
            >
              <Send size={14} />
            </IconButton>
          )}
        </div>
      </div>
      <div className="plugin-chat__composer-meta">
        {presentation === "copilot" || presentation === "pi" ? (
          <>
            <span className="plugin-chat__identity" title={title}>
              <BrandIcon size={12} aria-hidden="true" />
              <span>{title}</span>
            </span>
            <span className="plugin-chat__meta-divider" aria-hidden="true" />
            {permissionPicker}
          </>
        ) : null}
        {presentation === "claude" ? locationControl : null}
        <span className="sr-only" role="status" aria-live="polite">
          {active
            ? t(block.run?.status === "waiting" ? "pluginChat.waiting" : "pluginChat.streaming")
            : t("pluginChat.enterHint")}
        </span>
      </div>
    </form>
  );
}
