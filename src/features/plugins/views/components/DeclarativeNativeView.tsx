import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { Host, SshSession } from "@/lib/api/types";
import { reportError } from "@/lib/diagnostics";
import type { NativeViewProps } from "@/lib/panels/native/useNativeReadModel";
import { usePanelViewStateBridge } from "@/lib/panels/state/viewState";
import type { NativeDeclarativeViewDescriptor } from "@/lib/panels/native/windowProtocol";
import {
  normalizeBlocks,
  normalizeRefreshInterval,
  normalizeResult,
  type PluginBlock,
} from "@/lib/plugins/workspace/pluginView";
import type { DeclarativePluginView } from "@/lib/plugins/views/declarative";
import type {
  NativeDeclarativeCapabilities,
  NativeDeclarativeSession,
} from "@/lib/plugins/views/declarativeNative";
import { copyText } from "@/lib/session/clipboard";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
import "@/features/plugins/pluginTools.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeclarativePluginView as Renderer } from "./DeclarativePluginView";
import { PluginChat, type ChatServices } from "../../chat/components/PluginChat";
import { PluginMounts, type MountServices } from "../../mounts/components/PluginMounts";
import { PluginRestrictedAction } from "../../components/PluginSecuritySection";
import { SharedMounts, type SharedMountServices } from "../../mounts/components/SharedMounts";
import {
  DeclarativeSecretDraftScope,
  useDeclarativeSecretDraft,
} from "../../runtime/declarativeSecretDrafts";

function normalized(payload: unknown): DeclarativePluginView {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  return {
    revision: crypto.randomUUID(),
    title: typeof record.title === "string" ? record.title : "",
    blocks: normalizeBlocks(record.blocks),
    refreshIntervalMs: normalizeRefreshInterval(record.refreshIntervalMs),
  };
}

/** Host-rendered JSON views use an exact native lease and a closed action
 * gateway. They never load a frontend module, clone a singleton activation or
 * expose command names from the renderer snapshot. */
export function DeclarativeNativeView({
  client,
  record,
  visible = true,
}: Pick<NativeViewProps, "client" | "record"> & { visible?: boolean }) {
  const { i18n } = useTranslation();
  const descriptor = record.declarative as NativeDeclarativeViewDescriptor | undefined;
  const native = client.declarativeViews((error) =>
    reportError("plugins.declarative.nativeView", "transport", error),
  );
  const [view, setView] = useState<DeclarativePluginView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [attached, setAttached] = useState(false);
  const [hosts, setHosts] = useState<Host[]>([]);
  const [session, setSession] = useState<
    | (Pick<NativeDeclarativeSession, "token" | "pluginId" | "runtimeId" | "viewId"> & {
        capabilities: NativeDeclarativeCapabilities;
      })
    | null
  >(null);
  useBackgroundGuard(busy);
  const nativeCall = useCallback(
    <T,>(method: string, params: object = {}, signal?: AbortSignal) => {
      if (!session) return Promise.reject(new Error("panel.window.viewNotReady"));
      return native.call<T>(session.token, method, params as Record<string, unknown>, signal);
    },
    [native, session],
  );
  const mountServices = useMemo<MountServices | undefined>(() => {
    if (!attached) return undefined;
    return {
      call: (method, params, signal) => {
        const mapped =
          {
            dependencies: "mounts.dependencies.get",
            list: "mounts.list",
            documentation: "mounts.documentation",
            browse: "mounts.browse",
            mount: "mounts.mount",
            unmount: "mounts.unmount",
            open: "mounts.open",
          }[method] ?? method;
        return nativeCall(mapped, params, signal);
      },
      // Native admission rechecks the exact view, runtime generation and grant.
      authorize: async () => true,
      confirm: async (options) => nativeCall<boolean>("ui.confirm", { message: options.body }),
      pickFolder: () => nativeCall<string | null>("mounts.paths.local.pick", {}),
      loadSessions: async () => nativeCall<SshSession[]>("sessions.list"),
    };
  }, [attached, nativeCall]);
  const chatServices = useMemo<ChatServices | undefined>(() => {
    if (!attached || !session) return undefined;
    return {
      render: (locale) => native.render(record, locale ?? i18n.resolvedLanguage ?? i18n.language),
      run: async (command, input, signal) => {
        signal?.throwIfAborted();
        const result = await native.run(record, command, input);
        signal?.throwIfAborted();
        return result;
      },
      loadTargets: async () => {
        const sessions = await nativeCall<SshSession[]>("sessions.list");
        if (!session.capabilities.hostsRead) return { sessions, hosts: [] };
        try {
          const snapshot = await nativeCall<{ hosts: Host[] }>("hosts.snapshot");
          return { sessions, hosts: snapshot.hosts };
        } catch {
          // Host metadata is optional for chat rendering; the native call still
          // rejects any action that actually requires hosts.read.
          return { sessions, hosts: [] };
        }
      },
      confirm: async (options) => nativeCall<boolean>("ui.confirm", { message: options.body }),
      connect: (host, signal) => {
        if (!session) return Promise.reject(new Error("panel.window.viewNotReady"));
        return native.connect(session.token, host.id, signal);
      },
      openDialog: async (dialog) => {
        if (!session) throw new Error("panel.window.viewNotReady");
        const applied = await native.chatDialog(session.token, dialog);
        if (!applied) return null;
        return native.render(record, i18n.resolvedLanguage ?? i18n.language);
      },
      pickFolder: (title) => invoke<string | null>("plugin_pick_folder", { title }),
      pickExecutable: (title) => invoke<string | null>("plugin_pick_executable", { title }),
    };
  }, [attached, i18n.language, i18n.resolvedLanguage, native, nativeCall, record, session]);
  const sharedMountServices = useMemo<SharedMountServices | undefined>(() => {
    if (!attached || !session) return undefined;
    const capabilities = session.capabilities;
    const permissions = [
      ...(capabilities.hostsRead ? ["hosts.read"] : []),
      ...(capabilities.mountsRead ? ["mounts.read"] : []),
      ...(capabilities.mountsWrite ? ["mounts.write"] : []),
      ...(capabilities.mountsHostDetails ? ["mounts.hostDetails"] : []),
    ];
    return {
      runtimeId: session.runtimeId,
      restricted: !capabilities.uiTrusted,
      permissions,
      hosts,
      call: (method: string, params?: object) => nativeCall(method, params),
      confirm: (options) => nativeCall<boolean>("ui.confirm", { message: options.body }),
    };
  }, [attached, hosts, nativeCall, session]);
  useEffect(() => {
    let disposed = false;
    if (!descriptor) return;
    void (async () => {
      try {
        const opened = await native.open(record, descriptor);
        if (disposed) return;
        setSession({
          token: opened.token,
          pluginId: opened.pluginId,
          runtimeId: opened.runtimeId,
          viewId: opened.viewId,
          capabilities: opened.capabilities ?? {
            hostsRead: false,
            mountsRead: false,
            mountsWrite: false,
            mountsHostDetails: false,
            uiTrusted: false,
          },
        });
        setAttached(true);
        const payload = await native.render(record, i18n.resolvedLanguage ?? i18n.language);
        if (!disposed) setView(normalized(payload));
      } catch (cause) {
        if (!disposed) setError(String(cause));
      } finally {
        if (!disposed) setLoading(false);
      }
    })();
    return () => {
      disposed = true;
      setSession(null);
    };
  }, [descriptor, i18n.language, i18n.resolvedLanguage, native, record]);
  useEffect(() => {
    if (!attached || !view?.blocks.some((block) => block.type === "sharedMounts")) return;
    let disposed = false;
    void nativeCall<{ hosts: Host[] }>("hosts.snapshot")
      .then((snapshot) => {
        if (!disposed) setHosts(snapshot.hosts);
      })
      .catch((cause) => {
        if (!disposed) setError(String(cause));
      });
    return () => {
      disposed = true;
    };
  }, [attached, nativeCall, view]);
  const refresh = useCallback(
    (interactive = false) => {
      void interactive;
      setLoading(true);
      setError(null);
      return native
        .render(record, i18n.resolvedLanguage ?? i18n.language)
        .then((payload) => setView(normalized(payload)))
        .catch((cause) => setError(String(cause)))
        .finally(() => setLoading(false));
    },
    [i18n.language, i18n.resolvedLanguage, native, record],
  );
  if (!descriptor) return null;
  return (
    <DeclarativeSecretDraftScope client={client} record={record}>
      <Renderer
        pluginId={descriptor.pluginId}
        viewId={descriptor.viewId}
        view={view}
        visible={visible}
        loading={loading}
        error={error}
        onRefresh={refresh}
        services={{
          useViewState: usePanelViewStateBridge,
          useSecretState: useDeclarativeSecretDraft,
          useBusyGuard: (value) => {
            useBackgroundGuard(value);
          },
          run: async (request, signal) => {
            if (!session || !attached || request.revision !== view?.revision)
              throw new Error("plugin.invocation.cancelled");
            const block = view.blocks.find(
              (item): item is Extract<PluginBlock, { type: "form" }> =>
                item.type === "form" && item.id === request.formId,
            );
            const action = block?.actions.find((item) => item.id === request.actionId);
            if (!action) throw new Error("plugin.frontend.commandUnavailable");
            if (signal?.aborted) throw new Error("plugin.invocation.cancelled");
            setBusy(true);
            try {
              const response = await native.run(record, action.command, request.values);
              return normalizeResult(response);
            } finally {
              setBusy(false);
            }
          },
        }}
        reportFailure={(cause) => setError(String(cause))}
        errorAction={<PluginRestrictedAction />}
        copyResult={copyText}
        renderDomainBlock={(block) => {
          if (block.type === "mounts")
            return <PluginMounts pluginId={descriptor.pluginId} services={mountServices} />;
          if (block.type === "sharedMounts")
            return (
              <SharedMounts
                pluginId={descriptor.pluginId}
                viewId={descriptor.viewId}
                visible={visible}
                services={sharedMountServices}
              />
            );
          if (block.type === "chat")
            return (
              <PluginChat
                pluginId={descriptor.pluginId}
                viewId={descriptor.viewId}
                block={block}
                visible={visible}
                services={chatServices}
              />
            );
          throw new Error("plugin.frontend.viewUnavailable");
        }}
      />
    </DeclarativeSecretDraftScope>
  );
}
