import { convertFileSrc } from "@tauri-apps/api/core";
import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { ComponentType } from "react";
import type { PluginInfo, PluginSecurityState } from "@/lib/api/types";
import { reportError } from "@/lib/diagnostics";
import {
  createResourceScope,
  ResourceScopeClosed,
  ResourceScopeError,
  type ResourceScope,
} from "./resourceScope";
import { uiSdk, type FrontendContext, type FrontendModule, type FrontendViewProps } from "./uiSdk";

import { createFrontendFactoryComponent } from "./runtime/views/factory";
import type { FrontendViewOwner } from "./runtime/views/frontend";
import { openFrontendView } from "./runtime/views/frontend";
import { createBackgroundTaskRunner } from "./backgroundTasks/execution";
import { samePluginRuntime } from "@/lib/plugins/commands/runtime";
import { usePlugins } from "@/store/plugins";
import { callFrontend } from "./runtime/requests/frontend";
import type { UiResourceOptions } from "./contracts/runtime/resources";

export interface FrontendSession {
  token: string;
  pluginId: string;
  generation: number;
  runtimeId: string;
  entry: string;
  sdkVersion: string;
}
interface Runtime {
  plugin: PluginInfo;
  scope: ResourceScope;
  ready: Promise<void>;
  activated: boolean;
  retiring: boolean;
  token?: string;
  session?: FrontendSession;
  viewFactory?: boolean;
  views: Map<string, ComponentType<FrontendViewProps>>;
  factoryViews: Map<string, ComponentType<FrontendViewProps>>;
  commands: Map<
    string,
    (input: Record<string, unknown>, signal: AbortSignal) => unknown | Promise<unknown>
  >;
}

export interface FrontendTransport {
  open(id: string, runtimeId: string): Promise<FrontendSession>;
  /** Coordinator-only until an owner/document-scoped native gateway admits it. */
  openView?(token: string, viewId: string, instanceId: string): Promise<FrontendSession>;
  current(plugin: PluginInfo): boolean;
  ready(token: string): Promise<void>;
  close(token: string): Promise<void>;
  fail(token: string): Promise<void>;
  call<T>(
    token: string,
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T>;
  load(session: FrontendSession): Promise<FrontendModule>;
  report(pluginId: string, operation: string, error: unknown): void;
}

export function createFrontendRuntime(transport: FrontendTransport) {
  const runtimes = new Map<string, Runtime>();
  const listeners = new Set<() => void>();
  let revision = 0;
  const changed = () => {
    revision++;
    for (const receive of listeners) {
      try {
        receive();
      } catch (error) {
        transport.report("host", "subscription", error);
      }
    }
  };
  const stop = (id: string) => {
    const runtime = runtimes.get(id);
    if (!runtime) return;
    runtimes.delete(id);
    runtime.scope.dispose();
    runtime.views.clear();
    runtime.factoryViews.clear();
    runtime.commands.clear();
    changed();
  };
  const ensure = async (plugin: PluginInfo): Promise<Runtime> => {
    if (!plugin.frontend || plugin.status !== "running" || !plugin.runtimeId)
      throw new Error("plugin.notRunning");
    if (!transport.current(plugin)) throw new ResourceScopeClosed();
    let runtime = runtimes.get(plugin.id);
    if (runtime && !samePluginRuntime(runtime.plugin, plugin)) {
      stop(plugin.id);
      runtime = undefined;
    }
    if (!runtime) {
      const scope = createResourceScope({
        report: (error) => transport.report(plugin.id, "cleanup", error),
      });
      const current: Runtime = {
        plugin,
        scope,
        ready: Promise.resolve(),
        activated: false,
        retiring: false,
        views: new Map(),
        factoryViews: new Map(),
        commands: new Map(),
      };
      runtime = current;
      runtimes.set(plugin.id, current);
      const live = () => {
        if (
          current.retiring ||
          scope.signal.aborted ||
          runtimes.get(plugin.id) !== current ||
          !transport.current(plugin)
        )
          throw new ResourceScopeClosed();
      };
      const register = <T>(map: Map<string, T>, id: string, value: T, declared: boolean) => {
        live();
        if (!declared || typeof value !== "function")
          throw new Error("plugin.frontend.undeclaredContribution");
        if (map.has(id)) throw new Error("plugin.frontend.duplicateContribution");
        map.set(id, value);
        const release = scope.use(() => {
          if (map.get(id) === value) {
            map.delete(id);
            changed();
          }
        });
        changed();
        return release;
      };
      current.ready = (async () => {
        try {
          const session = await scope.acquire(
            () => transport.open(plugin.id, plugin.runtimeId!),
            (session) => transport.close(session.token),
            { timeoutMs: 15_000 },
          );
          live();
          if (session.sdkVersion !== uiSdk.version || session.pluginId !== plugin.id)
            throw new Error("plugin.frontend.sdkMismatch");
          if (session.runtimeId !== plugin.runtimeId) throw new ResourceScopeClosed();
          current.token = session.token;
          current.session = session;
          const module = await scope.run(() => transport.load(session), { timeoutMs: 15_000 });
          live();
          current.viewFactory = typeof module.createView === "function";
          if (typeof module.activate !== "function")
            throw new Error("plugin.frontend.missingActivate");
          const context: FrontendContext = Object.freeze({
            sdk: uiSdk,
            pluginId: plugin.id,
            signal: scope.signal,
            resources: scope,
            backgroundTasks: createBackgroundTaskRunner(scope.signal, live, plugin.id),
            api: Object.freeze({
              call: <T>(
                method: string,
                params: Record<string, unknown> = {},
                options: UiResourceOptions = {},
              ) => {
                live();
                return scope.run(
                  (signal) => transport.call<T>(session.token, method, params, signal),
                  {
                    timeoutMs: 60_000,
                    ...options,
                  },
                );
              },
            }),
            views: Object.freeze({
              register: (id: string, component: ComponentType<FrontendViewProps>) =>
                register(
                  current.views,
                  id,
                  component,
                  plugin.views.some((view) => view.id === id && view.kind === "component"),
                ),
            }),
            commands: Object.freeze({
              register: (
                id: string,
                handler: Runtime["commands"] extends Map<string, infer H> ? H : never,
              ) =>
                register(
                  current.commands,
                  id,
                  handler,
                  plugin.commands.some(
                    (command) =>
                      command.id === id && (plugin.runtime === "frontend" || command.frontend),
                  ),
                ),
            }),
          });
          await scope.acquire(
            () => module.activate(context),
            (cleanup) => cleanup?.(),
            { timeoutMs: 15_000 },
          );
          live();
          await scope.run(() => transport.ready(session.token), { timeoutMs: 15_000 });
          live();
          // Existing registered renderers retain their exact compatibility path.
          // Factory-only declarations gain a stable per-mounted-view adapter.
          if (current.viewFactory && transport.openView) {
            for (const view of plugin.views) {
              // These providers have no synchronous required Workspace/Screen
              // slot. Other providers still need their own
              // async slot/handle admission; never opt them in implicitly.
              if (
                view.kind !== "component" ||
                (view.provider &&
                  view.provider !== "forwarding" &&
                  view.provider !== "backgroundTasks" &&
                  view.provider !== "hostList" &&
                  view.provider !== "preferences") ||
                current.views.has(view.id)
              )
                continue;
              const View = createFrontendFactoryComponent((signal, state) =>
                mountView(plugin.id, view.id, session.token, state, signal),
              );
              register(current.views, view.id, View, true);
              current.factoryViews.set(view.id, View);
            }
          }
          current.activated = true;
          changed();
        } catch (error) {
          current.retiring = true;
          if (runtimes.get(plugin.id) === current) {
            if (current.token && !(error instanceof ResourceScopeClosed)) {
              try {
                await scope.run(() => transport.fail(current.token!), { timeoutMs: 15_000 });
              } catch (failure) {
                transport.report(plugin.id, "retire-failed-activation", failure);
              }
            }
            if (runtimes.get(plugin.id) === current) stop(plugin.id);
          }
          if (!(error instanceof ResourceScopeClosed))
            transport.report(plugin.id, "activate", error);
          throw error;
        }
      })();
    }
    await runtime.ready;
    if (
      runtimes.get(plugin.id) !== runtime ||
      runtime.scope.signal.aborted ||
      !transport.current(plugin)
    )
      throw new ResourceScopeClosed();
    return runtime;
  };
  /** Optional per-view initialization; never activates or starts a plugin.
   * null means legacy frontend: its component remains document-local.
   */
  const mountView = async (
    id: string,
    viewId: string,
    token: string,
    state?: { value: unknown },
    signal?: AbortSignal,
  ) => {
    const runtime = runtimes.get(id);
    const check = () => {
      if (
        !runtime ||
        runtimes.get(id) !== runtime ||
        runtime.token !== token ||
        !runtime.activated ||
        runtime.retiring ||
        runtime.scope.signal.aborted ||
        !transport.current(runtime.plugin) ||
        !runtime.plugin.views.some((view) => view.id === viewId && view.kind === "component")
      )
        throw new ResourceScopeClosed();
    };
    check();
    if (!runtime!.viewFactory || !transport.openView) return null;
    return openFrontendView({
      plugin: runtime!.plugin,
      viewId,
      activation: runtime!.session!,
      parent: runtime!.scope,
      transport,
      openView: transport.openView.bind(transport),
      check,
      state,
      signal,
    });
  };
  return {
    assetUrl: (pluginId: string, asset: string) => {
      const session = runtimes.get(pluginId)?.session;
      if (
        !session ||
        !asset ||
        asset.split("/").some((part) => !part || part === "." || part === "..")
      )
        throw new Error("plugin.frontend.expired");
      const base = convertFileSrc(session.token, "tunnelde-ui");
      return `${base}/${asset.split("/").map(encodeURIComponent).join("/")}`;
    },
    ensure: async (plugin: PluginInfo) => {
      await ensure(plugin);
    },
    async run(
      plugin: PluginInfo,
      command: string,
      input: Record<string, unknown>,
      signal?: AbortSignal,
    ) {
      if (signal?.aborted) throw new ResourceScopeError("extension.scope.cancelled");
      const runtime = await ensure(plugin);
      const handler = runtime.commands.get(command);
      if (!handler) throw new Error("plugin.frontend.commandUnavailable");
      return runtime.scope.run((lifetime) => handler(input, lifetime), {
        signal,
        timeoutMs: 60_000,
      });
    },
    view: (id: string, viewId: string, fingerprint?: string) => {
      const runtime = runtimes.get(id);
      return runtime?.activated &&
        !runtime.retiring &&
        !runtime.scope.signal.aborted &&
        transport.current(runtime.plugin) &&
        (fingerprint === undefined || runtime.plugin.fingerprint === fingerprint)
        ? runtime.views.get(viewId)
        : undefined;
    },
    /** Exact renderer identity only; not native adapter admission or authority. */
    isFactoryView(id: string, viewId: string, component: ComponentType<FrontendViewProps>) {
      const runtime = runtimes.get(id);
      return !!(
        runtime?.activated &&
        !runtime.retiring &&
        !runtime.scope.signal.aborted &&
        transport.current(runtime.plugin) &&
        runtime.factoryViews.get(viewId) === component &&
        runtime.views.get(viewId) === component
      );
    },
    /** Main-host admission candidates only; this neither opens nor activates a
     * module. Legacy registered renderers are NOT silently swapped for factories.
     * Return a fresh, non-secret owner projection, never the activation session.
     */
    factoryOwner(id: string, viewId: string, fingerprint?: string): FrontendViewOwner | undefined {
      const runtime = runtimes.get(id);
      const contribution = runtime?.plugin.views.find((view) => view.id === viewId);
      const component = runtime?.factoryViews.get(viewId);
      if (
        !runtime?.activated ||
        runtime.retiring ||
        runtime.scope.signal.aborted ||
        !runtime.session ||
        !component ||
        runtime.views.get(viewId) !== component ||
        !transport.current(runtime.plugin) ||
        (fingerprint !== undefined && runtime.plugin.fingerprint !== fingerprint) ||
        contribution?.location !== "sidebar" ||
        contribution.kind !== "component" ||
        contribution.provider ||
        contribution.allowFloating === false
      )
        return undefined;
      const { pluginId, runtimeId, generation, entry, sdkVersion } = runtime.session;
      return { pluginId, runtimeId, generation, entry, sdkVersion };
    },
    /** Explicit isolated-registration candidate for legacy `activate` modules.
     * The caller must not treat this as a singleton activation or factory. */
    legacyOwner(id: string, viewId: string, fingerprint?: string): FrontendViewOwner | undefined {
      const runtime = runtimes.get(id);
      const contribution = runtime?.plugin.views.find((view) => view.id === viewId);
      if (
        !runtime?.activated ||
        runtime.retiring ||
        runtime.scope.signal.aborted ||
        !runtime.session ||
        !runtime.plugin.frontend?.legacyViewActivation ||
        !runtime.views.has(viewId) ||
        !transport.current(runtime.plugin) ||
        (fingerprint !== undefined && runtime.plugin.fingerprint !== fingerprint) ||
        contribution?.location !== "sidebar" ||
        contribution.kind !== "component" ||
        contribution.provider ||
        contribution.allowFloating === false
      )
        return undefined;
      const { pluginId, runtimeId, generation, entry, sdkVersion } = runtime.session;
      return { pluginId, runtimeId, generation, entry, sdkVersion };
    },
    token: (id: string) => runtimes.get(id)?.token,
    mountView,
    /** Admit a committed view only against its exact activated module and renderer. */
    viewScope(
      id: string,
      viewId: string,
      token: string | undefined,
      component: ComponentType<FrontendViewProps>,
      fingerprint?: string,
    ): ResourceScope {
      const runtime = runtimes.get(id);
      if (
        !runtime ||
        !token ||
        runtime.token !== token ||
        !runtime.activated ||
        runtime.retiring ||
        runtime.scope.signal.aborted ||
        !transport.current(runtime.plugin) ||
        (fingerprint !== undefined && runtime.plugin.fingerprint !== fingerprint) ||
        runtime.views.get(viewId) !== component
      )
        throw new ResourceScopeClosed();
      return runtime.scope.child();
    },
    /** Domain providers use the selected runtime's existing transport and quotas. */
    async call<T>(
      id: string,
      token: string,
      method: string,
      params: Record<string, unknown> = {},
    ): Promise<T> {
      const runtime = runtimes.get(id);
      const live = () => {
        if (
          !runtime ||
          runtimes.get(id) !== runtime ||
          runtime.token !== token ||
          !runtime.activated ||
          runtime.retiring ||
          !transport.current(runtime.plugin) ||
          runtime.scope.signal.aborted
        )
          throw new ResourceScopeClosed();
      };
      live();
      const result = await runtime!.scope.run(
        (signal) => transport.call<T>(token, method, params, signal),
        {
          timeoutMs: 30_000,
        },
      );
      live();
      return result;
    },
    stop,
    dispose: () => {
      for (const id of [...runtimes.keys()]) stop(id);
    },
    revision: () => revision,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reconcileSecurity: (state: PluginSecurityState) => {
      for (const [id, runtime] of runtimes) {
        const grant = state.grants[id];
        if (
          state.restricted ||
          !grant ||
          runtime.plugin.permissions.some((p) => !grant.includes(p))
        )
          stop(id);
      }
    },
    reconcile: (plugins: PluginInfo[], restricted: boolean) => {
      for (const [id, runtime] of runtimes) {
        const plugin = plugins.find((item) => item.id === id);
        if (
          restricted ||
          !plugin ||
          plugin.status !== "running" ||
          !samePluginRuntime(plugin, runtime.plugin)
        )
          stop(id);
      }
    },
  };
}

export const frontendRuntime = createFrontendRuntime({
  open: (id, runtimeId) => invoke("plugin_frontend_open", { id, runtimeId }),
  openView: (token, viewId, instanceId) =>
    invoke("plugin_frontend_view_open", { token, viewId, instanceId }),
  current: (plugin) => {
    const state = usePlugins.getState();
    return (
      !state.stoppingIds.includes(plugin.id) &&
      samePluginRuntime(
        state.items.find((item) => item.id === plugin.id),
        plugin,
      )
    );
  },
  ready: (token) => invoke("plugin_frontend_ready", { token }),
  close: (token) => invoke("plugin_frontend_close", { token }),
  fail: async (token) => {
    await invoke("plugin_frontend_failed", { token });
  },
  call: (token, method, params, signal) =>
    callFrontend(
      invoke,
      (error) => reportError("plugins.frontend", "cancel-call", error),
      token,
      method,
      params,
      signal,
    ),
  load: (session) => {
    const base = convertFileSrc(session.token, "tunnelde-ui");
    const url = `${base}/${session.entry.split("/").map(encodeURIComponent).join("/")}`;
    return import(/* @vite-ignore */ url) as Promise<FrontendModule>;
  },
  report: (id, operation, error) => reportError(`plugins.${id}.frontend`, operation, error),
});

if (import.meta.hot) import.meta.hot.dispose(() => frontendRuntime.dispose());
