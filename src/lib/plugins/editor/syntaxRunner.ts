import { api } from "@/lib/api/ipc";
import type { PluginInfo } from "@/lib/api/types";
import { hasPluginGrant, usePluginSecurity } from "@/store/plugins/pluginSecurity";
import { usePlugins } from "@/store/plugins";
import { editorDocument } from "@/store/editors";
import type { SyntaxDocumentSnapshot } from "@/features/editor/syntax/useEditorSyntax";
import i18n from "@/i18n/i18n";
import { samePluginAction } from "../commands/identity";
import { samePluginRuntime } from "../commands/runtime";
import { scheduleLatestSyntaxCall } from "./syntaxScheduler";
import {
  editorSyntaxMatches,
  syntaxScalarBoundary,
  syntaxProviders,
  parseSyntaxResult,
  SYNTAX_REQUEST_MAX_BYTES,
  SYNTAX_RESULT_MAX_BYTES,
  SYNTAX_SOURCE_MAX_BYTES,
  type SyntaxProvider,
  type SyntaxToken,
} from "./syntax";
import type {
  SyntaxDocumentMetadata,
  SyntaxProviderRequest,
  SyntaxWindowRequest,
} from "./syntaxProtocol";
import { syntaxWindow } from "./syntaxProtocol";

const textBytes = (value: string) => new TextEncoder().encode(value).length;

function documentExtension(path: string, supported: readonly string[]): string {
  const name = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return (
    supported.find((extension) => name.endsWith(`.${extension.toLowerCase()}`)) ??
    supported[0] ??
    ""
  );
}

export interface SyntaxHighlightTarget {
  provider: SyntaxProvider;
  document: SyntaxDocumentSnapshot;
  window?: { offset: number; length: number } | null;
  /** Read-only previews supply text directly; they are not editor API buffers. */
  inlineWindow?: boolean;
  isCurrent?: () => boolean;
}

function metadata(document: SyntaxDocumentSnapshot): SyntaxDocumentMetadata {
  return {
    tabId: document.tabId,
    documentId: document.documentId,
    version: document.version,
    path: document.path,
    name: document.name,
  };
}

function requestFor(target: SyntaxHighlightTarget): SyntaxProviderRequest | null {
  const document = target.document;
  const sourceBytes = textBytes(document.content);
  if (!target.window && sourceBytes > SYNTAX_SOURCE_MAX_BYTES) return null;
  if (target.window) {
    let window: { offset: number; length: number };
    try {
      window = syntaxWindow(target.window.offset, target.window.length);
    } catch {
      return null;
    }
    const end = window.offset + window.length;
    if (
      end > document.content.length ||
      !syntaxScalarBoundary(document.content, window.offset) ||
      !syntaxScalarBoundary(document.content, end)
    )
      return null;
    if (target.inlineWindow) {
      const source = document.content.slice(window.offset, end);
      const request: SyntaxProviderRequest = {
        mode: "inline",
        source,
        document: metadata(document),
        extensions: [documentExtension(document.path, target.provider.extensions)],
        _locale: i18n.resolvedLanguage ?? i18n.language,
      };
      return textBytes(source) <= SYNTAX_SOURCE_MAX_BYTES &&
        textBytes(JSON.stringify(request)) <= SYNTAX_REQUEST_MAX_BYTES
        ? request
        : null;
    }
    const request: SyntaxWindowRequest = {
      mode: "window",
      source: null,
      document: metadata(document),
      extensions: [documentExtension(document.path, target.provider.extensions)],
      range: window,
      _locale: i18n.resolvedLanguage ?? i18n.language,
    };
    return textBytes(JSON.stringify(request)) <= SYNTAX_REQUEST_MAX_BYTES ? request : null;
  }
  const request = {
    mode: "inline" as const,
    source: document.content,
    document: metadata(document),
    extensions: target.provider.extensions,
    _locale: i18n.resolvedLanguage ?? i18n.language,
  };
  return textBytes(JSON.stringify(request)) <= SYNTAX_REQUEST_MAX_BYTES ? request : null;
}

/** Prefer a live provider even if an earlier matching package could be started. */
export function selectSyntaxProvider(
  path: string,
  items: PluginInfo[],
  stoppingIds: string[],
  security: ReturnType<typeof usePluginSecurity.getState>["state"],
) {
  if (security.restricted) return null;
  let fallback: SyntaxProvider | null = null;
  for (const candidate of syntaxProviders(path, items)) {
    const plugin = items.find((item) => item.id === candidate.id);
    if (
      !plugin ||
      stoppingIds.includes(plugin.id) ||
      !plugin.permissions.includes("editor.read") ||
      !hasPluginGrant(security, plugin)
    )
      continue;
    if (plugin.status === "running") return candidate;
    if (!fallback && usePlugins.getState().canStartAutomatically(plugin.id)) fallback = candidate;
  }
  return fallback;
}

function authorized(plugin: PluginInfo): boolean {
  const security = usePluginSecurity.getState().state;
  if (security.restricted) return false;
  return hasPluginGrant(security, plugin);
}

/** Auto-highlighting starts only a previously approved editor provider. */
export async function runSyntaxHighlighting(
  target: SyntaxHighlightTarget,
  signal: AbortSignal,
): Promise<SyntaxToken[] | null> {
  if (signal.aborted || target.isCurrent?.() === false) return null;
  const { provider, document } = target;
  const original = usePlugins.getState().items.find((item) => item.id === provider.id);
  const command = original?.commands.find((item) => item.id === provider.command);
  if (
    !original ||
    original.enabled === false ||
    !command?.editor?.syntax ||
    command.editor.format === true ||
    !editorSyntaxMatches(document.path, command.editor.extensions) ||
    !original.permissions.includes("editor.read") ||
    usePlugins.getState().stoppingIds.includes(original.id) ||
    !authorized(original)
  )
    return null;
  const request = requestFor(target);
  if (!request) return null;
  try {
    if (original.status !== "running")
      await usePlugins.getState().startForContribution(original.id);
    if (signal.aborted) return null;
    const runningPlugin = usePlugins.getState().items.find((item) => item.id === provider.id);
    if (
      !runningPlugin ||
      runningPlugin.status !== "running" ||
      runningPlugin.enabled === false ||
      !authorized(runningPlugin) ||
      usePlugins.getState().stoppingIds.includes(original.id) ||
      !samePluginAction(runningPlugin, original, { id: provider.id, command: provider.command })
    )
      return null;
    const runtimeSnapshot = runningPlugin;
    const runtimeKey = `${provider.id}:${runtimeSnapshot.runtimeId ?? runtimeSnapshot.fingerprint ?? ""}`;
    const result = await scheduleLatestSyntaxCall(
      runtimeKey,
      () =>
        signal.aborted || target.isCurrent?.() === false
          ? Promise.resolve(null)
          : api.pluginRun(
              provider.id,
              provider.command,
              request as unknown as Record<string, unknown>,
              runningPlugin.runtimeId ?? "",
            ),
      signal,
    );
    if (signal.aborted) return null;
    const latest = usePlugins.getState().items.find((item) => item.id === provider.id);
    const current = target.isCurrent ? null : editorDocument(document.tabId);
    const currentDocument = target.isCurrent
      ? target.isCurrent()
      : !!current &&
        current.documentId === document.documentId &&
        current.version === document.version;
    if (
      !currentDocument ||
      usePlugins.getState().stoppingIds.includes(original.id) ||
      !samePluginAction(latest, original, { id: provider.id, command: provider.command }) ||
      latest.status !== "running" ||
      !samePluginRuntime(latest, runtimeSnapshot) ||
      !authorized(latest)
    )
      return null;
    const source = target.window
      ? document.content.slice(target.window.offset, target.window.offset + target.window.length)
      : document.content;
    const tokens = parseSyntaxResult(result, source);
    if (textBytes(JSON.stringify({ tokens })) > SYNTAX_RESULT_MAX_BYTES) return null;
    return tokens;
  } catch {
    return null;
  }
}
