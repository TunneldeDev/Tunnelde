import { create } from "zustand";

import i18n from "@/i18n/i18n";
import { captureError, notifyError } from "@/lib/api/errors";
import { notifyPluginFailure } from "@/lib/plugins/runtime/notifications";
import { api, isTauri } from "@/lib/api/ipc";
import type { PluginInfo } from "@/lib/api/types";
import { isEditorOnDemandPlugin } from "@/lib/plugins/runtime/onDemand";
import {
  restoreOnLaunchIds,
  selectedRuntimePlugins,
  setRestoreOnLaunch,
} from "@/lib/plugins/runtime/activationPersistence";
import { normalizeResult } from "@/lib/plugins/workspace/pluginView";
import { useShortcutConflicts } from "@/store/preferences/shortcutConflicts";
import { trackStatusActivity } from "@/store/workspace/statusActivity";

import {
  isPluginInvocationCancelled,
  PluginInvocationCancelled,
  withPluginInvocation,
} from "@/lib/plugins/commands/runtime";

const MAX_AUTOMATIC_START_ATTEMPTS = 3;

export const usePlugins = create<PluginsStore>((set, get) => {
  const operations = new Map<
    string,
    {
      promise: Promise<void>;
      controller: AbortController;
      kind: "start" | "stop" | "command" | "other";
    }
  >();
  const installations = new Map<string, Promise<boolean>>();
  const revisions = new Map<string, number>();
  let revision = 0;
  let listRequest = 0;
  let reloadRequest: Promise<void> | null = null;
  const manuallyStopped = new Set<string>();
  const automaticStarts = new Map<string, AbortController>();
  const exhaustedStarts = new Set<string>();

  const publishOperations = () => {
    const busyIds = [...operations.keys()];
    const startingIds = [...operations]
      .filter(([, operation]) => operation.kind === "start")
      .map(([id]) => id);
    const stoppingIds = [...operations].filter(([, op]) => op.kind === "stop").map(([id]) => id);
    const commandingIds = [...operations]
      .filter(([, op]) => op.kind === "command")
      .map(([id]) => id);
    set({ busyIds, busy: busyIds[0] ?? null, startingIds, stoppingIds, commandingIds });
  };
  const touch = (id: string) => {
    revisions.set(id, ++revision);
    return revision;
  };
  const readList = async (request: () => Promise<PluginInfo[]>) => {
    const requestId = ++listRequest;
    const startedAt = revision;
    try {
      const items = await trackStatusActivity("plugins", request);
      if (requestId !== listRequest) return;
      set((state) => {
        const current = new Map(state.items.map((item) => [item.id, item]));
        const changed = (id: string) => (revisions.get(id) ?? 0) > startedAt || operations.has(id);
        const ids = new Set(items.map((item) => item.id));
        return {
          items: [
            ...items.flatMap((item) => {
              if (!changed(item.id)) return [item];
              const latest = current.get(item.id);
              return latest ? [latest] : [];
            }),
            ...state.items.filter((item) => !ids.has(item.id) && changed(item.id)),
          ],
        };
      });
    } catch (error) {
      if (requestId === listRequest) notifyError(error, { domain: "plugins", operation: "list" });
    }
  };

  // Stop supersedes activation and commands, including consent/transport waits. Other operations
  // remain serialized per plugin, without blocking unrelated plugins.
  const operate = (
    id: string,
    action: (startedAt: number, signal: AbortSignal) => Promise<void>,
    kind: "start" | "stop" | "command" | "other" = "other",
    parentSignal?: AbortSignal,
  ) => {
    const pending = operations.get(id);
    if (pending) {
      if (kind !== "stop" || !["start", "command"].includes(pending.kind)) return pending.promise;
      pending.controller.abort();
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    parentSignal?.addEventListener("abort", cancel, { once: true });
    if (parentSignal?.aborted) controller.abort();
    const pendingReload = reloadRequest;
    touch(id);
    const request = Promise.resolve().then(async () => {
      try {
        if (pendingReload) await pendingReload;
        if (!controller.signal.aborted) await action(touch(id), controller.signal);
      } finally {
        parentSignal?.removeEventListener("abort", cancel);
        if (operations.get(id)?.promise === request) {
          operations.delete(id);
          publishOperations();
        }
      }
    });
    operations.set(id, { promise: request, controller, kind });
    publishOperations();
    return request;
  };

  const changeStatus = (
    id: string,
    request: (signal: AbortSignal, startedAt: number) => Promise<PluginInfo | null>,
    starting = false,
    onFailure = (error: unknown) => notifyPluginFailure(id, error),
    parentSignal?: AbortSignal,
  ) =>
    operate(
      id,
      async (startedAt, signal) => {
        try {
          const info = await request(signal, startedAt);
          if (signal.aborted) return;
          // A pushed failure/status event may already be newer than this response.
          if (info && revisions.get(id) === startedAt) get().apply(info);
          const current = get().items.find((item) => item.id === id);
          if (starting && info && current?.status === "failed") {
            onFailure(new Error(current.error || i18n.t("pluginErrors.unknown")));
          }
        } catch (error) {
          if (signal.aborted) return;
          if (isTauri()) {
            const { reportPluginExecutionFailure } = await import("@/store/plugins/pluginSecurity");
            if (signal.aborted) return;
            reportPluginExecutionFailure(error);
          }
          if (starting) onFailure(error);
          else
            notifyError(error, {
              domain: "plugins",
              operation: starting ? "start" : "stop",
            });
        }
      },
      starting ? "start" : "stop",
      parentSignal,
    );
  const isAutomaticStartEligible = (info: PluginInfo | undefined) =>
    !!info && info.enabled !== false && info.runtime !== "theme";
  const startRequest = async (id: string, signal: AbortSignal, startedAt: number) => {
    const info = get().items.find((item) => item.id === id);
    if (info?.enabled === false) throw new Error("plugin.disabled");
    if (info?.runtime === "theme") return null;
    const plan = isTauri()
      ? await api.pluginActivationPlan(id, info?.fingerprint ?? "")
      : { root: id, packages: info ? [info] : [] };
    if (signal.aborted) return null;
    if (isTauri() && info) {
      const { ensurePluginPermission } = await import("@/store/plugins/pluginSecurity");
      for (const step of plan.packages) {
        if (signal.aborted || !(await ensurePluginPermission(step, signal))) return null;
      }
    }
    if (signal.aborted) return null;
    const permit = isTauri()
      ? await api.pluginPrepareStart(
          id,
          info?.fingerprint ?? "",
          plan.packages.map((step) => ({ id: step.id, fingerprint: step.fingerprint ?? "" })),
        )
      : null;
    if (signal.aborted) return null;
    if (
      isTauri() &&
      plan.packages.some(
        (step) => !["wasm", "declarative", "frontend"].includes(step.runtime ?? "node"),
      )
    ) {
      const { ensureNodeRuntime } =
        await import("@/features/plugins/components/NodeRuntimeSection");
      if (signal.aborted || !(await ensureNodeRuntime(signal))) return null;
    }
    if (signal.aborted) return null;
    const started = await api.pluginStart(id, permit);
    if (signal.aborted) return null;
    if (revisions.get(id) === startedAt) get().apply(started);
    if (started.frontend && started.status === "running") {
      const { frontendRuntime } = await import("@/lib/extensions/frontendRuntime");
      try {
        await frontendRuntime.ensure(started);
      } catch (error) {
        if (!signal.aborted) await readList(api.pluginsList);
        throw error;
      }
    }
    return started;
  };

  const canStartAutomatically = (id: string) =>
    !exhaustedStarts.has(id) && !manuallyStopped.has(id);
  const startAutomatically = async (id: string): Promise<void> => {
    if (automaticStarts.has(id) || !canStartAutomatically(id)) return;
    const controller = new AbortController();
    automaticStarts.set(id, controller);
    try {
      // Finish an existing command or enablement mutation before counting activation attempts.
      await operations.get(id)?.promise;
      let failure: unknown;
      for (let attempt = 1; attempt <= MAX_AUTOMATIC_START_ATTEMPTS; attempt += 1) {
        if (controller.signal.aborted || manuallyStopped.has(id)) return;
        const info = get().items.find((item) => item.id === id);
        if (!isAutomaticStartEligible(info) || (info?.status === "running" && !failure)) return;
        let result: PluginInfo | null = null;
        failure = undefined;
        await changeStatus(
          id,
          async (signal, startedAt) => {
            result = await startRequest(id, signal, startedAt);
            return result;
          },
          true,
          (error) => {
            failure = error;
          },
          controller.signal,
        );
        if (controller.signal.aborted || manuallyStopped.has(id)) return;
        // Declined permission/runtime setup ends this activation without repeatedly prompting.
        if (!result && !failure) {
          exhaustedStarts.add(id);
          return;
        }
        if (!failure && get().items.find((item) => item.id === id)?.status === "running") return;
        if (attempt === MAX_AUTOMATIC_START_ATTEMPTS) {
          exhaustedStarts.add(id);
          notifyPluginFailure(id, failure ?? new Error(i18n.t("pluginErrors.unknown")));
        }
      }
    } finally {
      if (automaticStarts.get(id) === controller) automaticStarts.delete(id);
      if (exhaustedStarts.has(id)) set({ items: [...get().items] });
    }
  };

  const reconcileRuntime = (id: string) => {
    const info = get().items.find((item) => item.id === id);
    if (
      !info ||
      info.status === "running" ||
      operations.has(id) ||
      manuallyStopped.has(id) ||
      isEditorOnDemandPlugin(info) ||
      !restoreOnLaunchIds()?.includes(id) ||
      !isAutomaticStartEligible(info)
    )
      return;
    void startAutomatically(id);
  };

  return {
    items: [],
    busy: null,
    busyIds: [],
    startingIds: [],
    stoppingIds: [],
    commandingIds: [],
    reloading: false,
    outputs: {},
    clearOutput: (id) =>
      set((state) => ({
        outputs: Object.fromEntries(Object.entries(state.outputs).filter(([key]) => key !== id)),
      })),

    load: () => reloadRequest ?? readList(api.pluginsList),

    refreshActivation: async (request) => {
      // Activation cannot wait for reload: reload itself may be waiting for the
      // starting operation. Ordinary list loads also preserve busy items, so a
      // missed native state event needs this independent authoritative read.
      const startedAt = revision;
      const items = await api.pluginsList();
      for (const plugin of items) {
        if (
          (request &&
            (plugin.status !== "running" ||
              !plugin.frontend ||
              !plugin.runtimeId ||
              plugin.id !== request.id ||
              plugin.runtimeId !== request.runtimeId)) ||
          (revisions.get(plugin.id) ?? 0) > startedAt ||
          get().stoppingIds.includes(plugin.id)
        )
          continue;
        const operation = operations.get(plugin.id);
        if (operation && operation.kind !== "start") continue;
        get().apply(plugin);
      }
      if (!request) {
        const known = new Set(items.map((plugin) => plugin.id));
        set((state) => ({
          items: state.items.filter(
            (plugin) =>
              known.has(plugin.id) ||
              (revisions.get(plugin.id) ?? 0) > startedAt ||
              operations.has(plugin.id),
          ),
        }));
      }
    },

    reload: () => {
      if (reloadRequest) return reloadRequest;
      ++listRequest;
      const pending = [...operations.values()].map((operation) => operation.promise);
      const pendingInstalls = [...installations.values()];
      reloadRequest = Promise.resolve()
        .then(async () => {
          await Promise.allSettled([...pending, ...pendingInstalls]);
          await readList(api.pluginReload);
        })
        .finally(() => {
          reloadRequest = null;
          set({ reloading: false });
        });
      set({ reloading: true });
      return reloadRequest;
    },

    install: (path) => {
      const existing = installations.get(path);
      if (existing) return existing;
      const pendingReload = reloadRequest;
      const request = Promise.resolve()
        .then(async () => {
          try {
            if (pendingReload) await pendingReload;
            const before = get().items;
            const info = await api.pluginInstall(path);
            const previous = before.find((item) => item.id === info.id);
            get().apply(info);
            setRestoreOnLaunch(info.id, false);
            useShortcutConflicts.getState().enqueue(previous, info, get().items);
            await readList(api.pluginsList);
            return true;
          } catch (error) {
            notifyError(error, { domain: "plugins", operation: "install" });
            return false;
          }
        })
        .finally(() => installations.delete(path));
      installations.set(path, request);
      return request;
    },

    apply: (info) => {
      touch(info.id);
      set((state) => ({
        items: state.items.some((item) => item.id === info.id)
          ? state.items.map((item) => (item.id === info.id ? info : item))
          : [...state.items, info],
      }));
    },

    start: (id) => {
      manuallyStopped.delete(id);
      exhaustedStarts.delete(id);
      const info = get().items.find((item) => item.id === id);
      setRestoreOnLaunch(id, !isEditorOnDemandPlugin(info));
      return changeStatus(id, (signal, startedAt) => startRequest(id, signal, startedAt), true);
    },
    startOnDemand: (id) => {
      manuallyStopped.delete(id);
      exhaustedStarts.delete(id);
      setRestoreOnLaunch(id, false);
      return changeStatus(id, (signal, startedAt) => startRequest(id, signal, startedAt), true);
    },
    canStartAutomatically,
    startForContribution: startAutomatically,
    startEnabled: async () => {
      const ids = selectedRuntimePlugins(
        get().items,
        (info) =>
          !isEditorOnDemandPlugin(info) &&
          isAutomaticStartEligible(info) &&
          info.status !== "running",
      ).map((info) => info.id);
      await Promise.all(ids.map((id) => startAutomatically(id)));
    },
    reconcileRuntime,

    resetAutomaticRecovery: () => {
      for (const controller of automaticStarts.values()) controller.abort();
      automaticStarts.clear();
      exhaustedStarts.clear();
      manuallyStopped.clear();
    },

    stop: (id) => {
      manuallyStopped.add(id);
      automaticStarts.get(id)?.abort();
      return changeStatus(id, () => api.pluginStop(id));
    },

    installMarket: async (entry, sourceId, taskId, update, onError) => {
      let success = false;
      await operate(entry.id, async () => {
        try {
          const previous = get().items.find((item) => item.id === entry.id);
          const info = await api.marketplaceDownload(
            sourceId,
            entry.id,
            entry.version,
            entry.sha256,
            taskId,
            update,
          );
          get().apply(info);
          useShortcutConflicts.getState().enqueue(previous, info, get().items);
          success = true;
        } catch (error) {
          onError?.(error);
          if (!(
            typeof error === "object" &&
            error !== null &&
            "message" in error &&
            error.message === "market.cancelled"
          ))
            notifyError(error, { domain: "plugins", operation: "installMarket" });
        }
      });
      return success;
    },

    uninstall: (id) =>
      operate(id, async () => {
        try {
          await api.pluginUninstall(id);
          setRestoreOnLaunch(id, false);
          touch(id);
          set((state) => ({
            items: state.items.filter((item) => item.id !== id),
            outputs: Object.fromEntries(
              Object.entries(state.outputs).filter(([key]) => key !== id),
            ),
          }));
        } catch (error) {
          notifyError(error, { domain: "plugins", operation: "uninstall" });
        }
      }),

    setEnabled: async (id, enabled) => {
      const wasStopped = manuallyStopped.has(id);
      if (!enabled) {
        manuallyStopped.add(id);
        automaticStarts.get(id)?.abort();
      }
      let updated = false;
      await operate(
        id,
        async () => {
          try {
            const info = await api.pluginSetEnabled(id, enabled);
            if (enabled) {
              manuallyStopped.delete(id);
              exhaustedStarts.delete(id);
            }
            get().apply(info);
            updated = true;
          } catch (error) {
            notifyError(error, { domain: "plugins", operation: "setEnabled" });
          }
        },
        "stop",
      );
      if (!updated) {
        if (!wasStopped) manuallyStopped.delete(id);
        return;
      }
      setRestoreOnLaunch(id, false);
    },

    execute: async (id, command, input, parentSignal) => {
      if (operations.has(id)) throw new Error("plugin.api.busy");
      const original = get().items.find((item) => item.id === id);
      let result: unknown;
      let invoked = false;
      await operate(
        id,
        async (_, signal) => {
          invoked = true;
          let invocationPlugin = get().items.find((item) => item.id === id);
          if (invocationPlugin?.status !== "running") {
            await startRequest(id, signal, revisions.get(id) ?? revision);
            invocationPlugin = get().items.find((item) => item.id === id);
            setRestoreOnLaunch(id, !isEditorOnDemandPlugin(invocationPlugin));
          }
          result = await withPluginInvocation(
            original,
            async (info, lifetime, check) => {
              if (isTauri()) {
                const { ensurePluginPermission } = await import("@/store/plugins/pluginSecurity");
                check();
                const allowed = await ensurePluginPermission(info, lifetime);
                check();
                if (!allowed) throw new Error("plugin.permissionDenied");
              }
              check();
              // Construct document input only after consent and lifetime checks.
              const params = input();
              check();
              return api.pluginRun(id, command, params, info.runtimeId ?? "");
            },
            signal,
          );
        },
        "command",
        parentSignal,
      );
      if (!invoked) throw new PluginInvocationCancelled();
      return result;
    },

    run: (id, command) => {
      const original = get().items.find((item) => item.id === id);
      return operate(
        id,
        async (_, signal) => {
          try {
            let invocationPlugin = get().items.find((item) => item.id === id);
            if (invocationPlugin?.status !== "running") {
              await startRequest(id, signal, revisions.get(id) ?? revision);
              invocationPlugin = get().items.find((item) => item.id === id);
              setRestoreOnLaunch(id, !isEditorOnDemandPlugin(invocationPlugin));
            }
            const result = await withPluginInvocation(
              original,
              async (info, lifetime, check) => {
                if (isTauri()) {
                  const { ensurePluginPermission } = await import("@/store/plugins/pluginSecurity");
                  check();
                  const allowed = await ensurePluginPermission(info, lifetime);
                  check();
                  if (!allowed) throw new Error("plugin.permissionDenied");
                }
                return api.pluginRun(
                  id,
                  command,
                  {
                    _locale: i18n.resolvedLanguage ?? i18n.language,
                  },
                  info.runtimeId ?? "",
                );
              },
              signal,
            );
            if (signal.aborted) return;
            const output = normalizeResult(result);
            set((state) => ({ outputs: { ...state.outputs, [id]: output } }));
          } catch (error) {
            if (
              signal.aborted ||
              isPluginInvocationCancelled(error) ||
              (error instanceof Error && error.message === "plugin.permissionDenied")
            )
              return;
            if (isTauri()) {
              const { reportPluginExecutionFailure } =
                await import("@/store/plugins/pluginSecurity");
              if (signal.aborted) return;
              reportPluginExecutionFailure(error);
            }
            const output = {
              text:
                error instanceof Error && error.message === "resultTooLarge"
                  ? i18n.t("pluginView.resultTooLarge")
                  : captureError(error, { domain: "plugins", operation: "execute" }).userMessage,
              error: true,
            };
            set((state) => ({ outputs: { ...state.outputs, [id]: output } }));
          }
        },
        "command",
      );
    },
  };
});

import type { PluginsStore } from "./model";
export type { PluginOutput } from "./model";
