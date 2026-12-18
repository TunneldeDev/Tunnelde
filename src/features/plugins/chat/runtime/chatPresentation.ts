import type { TFunction } from "i18next";
import type { Host, SshSession } from "@/lib/api/types";
import { chatConnectableHosts, chatTargets } from "@/lib/plugins/services/chatTargets";
import { chatExecutionKey, type PluginChatBlock } from "@/lib/plugins/services/pluginChat";
import { Asterisk, Code2, Sparkles, Terminal } from "lucide-react";
import { unsupportedReadOnly } from "../components/PluginChatComposer";
export function chatPresentation({
  block,
  active,
  drafts,
  t,
  sshSessions,
  hosts,
}: {
  block: PluginChatBlock;
  active: boolean;
  drafts: Record<string, string>;
  t: TFunction;
  sshSessions: SshSession[];
  hosts: Host[];
}) {
  const messages = block.messages.filter(
    (message) =>
      message.role !== "assistant" ||
      message.content.trim() ||
      !!message.activity?.length ||
      (message.status === "streaming" && active),
  );
  const draft = drafts[block.activeSessionId] ?? "";
  const title = block.title || t("pluginChat.title");
  const primaryProtocol =
    block.profilePolicy?.primaryProtocols.length === 1
      ? block.profilePolicy.primaryProtocols[0]
      : null;
  const presentation: "claude" | "codex" | "pi" | "copilot" =
    primaryProtocol === "claude-code"
      ? "claude"
      : primaryProtocol === "codex"
        ? "codex"
        : primaryProtocol === "pi"
          ? "pi"
          : "copilot";
  const BrandIcon =
    presentation === "claude"
      ? Asterisk
      : presentation === "codex"
        ? Code2
        : presentation === "pi"
          ? Terminal
          : Sparkles;
  const configureLabel = block.title
    ? t("pluginChat.configureNamed", { name: block.title })
    : t("pluginChat.configure");
  const profile =
    block.config?.profiles.find((item) => item.id === block.modelId) ??
    block.config?.profiles.find((item) => item.id === block.config?.activeProfileId);
  const agentReady =
    !block.commands.prepare ||
    (block.readiness?.status === "ready" &&
      block.readiness.profileId === block.modelId &&
      block.readiness.mode === block.mode &&
      block.readiness.targetKey === chatExecutionKey(block.execution));
  const readOnlyUnavailable =
    block.mode === "readOnly" &&
    unsupportedReadOnly(profile?.protocol || primaryProtocol || undefined);
  const remoteSession =
    block.execution?.kind === "remote"
      ? block.execution.sessionId
      : block.execution?.kind === "local"
        ? undefined
        : profile?.remote?.sessionId || profile?.sessionId;
  const targets = chatTargets(sshSessions, hosts, remoteSession);
  const connectableHosts = chatConnectableHosts(sshSessions, hosts);
  const liveTarget = targets.find((item) => item.id === remoteSession);
  const location = remoteSession
    ? liveTarget?.title || block.execution?.title || t("pluginChat.remoteExecution")
    : t("pluginChat.localExecution");
  const locationDetail =
    block.execution?.cwd ||
    (remoteSession
      ? [remoteSession, profile?.remote?.directory || profile?.cwd].filter(Boolean).join(" · ")
      : profile?.cwd);
  return {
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
  };
}
