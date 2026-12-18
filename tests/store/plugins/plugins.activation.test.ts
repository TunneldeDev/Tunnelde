import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PluginInfo } from "@/lib/api/types";

const { apiMock, native, ensureNode, ensurePermission, frontend } = vi.hoisted(() => ({
  native: vi.fn(() => false),
  ensureNode: vi.fn(),
  ensurePermission: vi.fn(),
  frontend: { ensure: vi.fn(), stop: vi.fn() },
  apiMock: {
    pluginsList: vi.fn(),
    pluginReload: vi.fn(),
    pluginInstall: vi.fn(),
    pluginStart: vi.fn(),
    pluginPrepareStart: vi.fn(),
    pluginActivationPlan: vi.fn(),
    pluginStop: vi.fn(),
    pluginRun: vi.fn(),
    pluginUninstall: vi.fn(),
    pluginSetEnabled: vi.fn(),
    marketplaceDownload: vi.fn(),
    openLatestLog: vi.fn(),
  },
}));

vi.mock("@/lib/api/ipc", () => ({ api: apiMock, isTauri: native }));

vi.mock("@/features/plugins/components/NodeRuntimeSection", () => ({
  ensureNodeRuntime: ensureNode,
}));

vi.mock("@/store/plugins/pluginSecurity", () => ({
  ensurePluginPermission: ensurePermission,
  reportPluginExecutionFailure: vi.fn(),
}));

vi.mock("@/store/ui/toasts", () => ({ toast: vi.fn() }));

vi.mock("@/lib/extensions/frontendRuntime", () => ({ frontendRuntime: frontend }));

import { usePlugins } from "@/store/plugins";

import { toast } from "@/store/ui/toasts";
import { setRestoreOnLaunch } from "@/lib/plugins/runtime/activationPersistence";

const plugin: PluginInfo = {
  id: "hello",
  runtimeId: "boot:1",
  name: "Hello",
  version: "1.0.0",
  apiVersion: 1,
  description: null,
  commands: [],
  views: [],
  permissions: [],
  status: "stopped",
  error: null,
  path: "plugins/hello",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

beforeEach(() => {
  localStorage.removeItem("tunnelde.plugins.restore-on-launch");
  usePlugins.getState().resetAutomaticRecovery();
  vi.resetAllMocks();
  native.mockReturnValue(false);
  ensurePermission.mockResolvedValue(true);
  apiMock.pluginPrepareStart.mockResolvedValue({ fingerprint: "package", stamp: "boot:1" });
  apiMock.pluginActivationPlan.mockImplementation(async (id: string) => ({
    root: id,
    packages: usePlugins.getState().items.filter((item) => item.id === id),
  }));
  usePlugins.setState({
    items: [plugin],
    busy: null,
    busyIds: [],
    reloading: false,
    outputs: {},
  });
});
describe("plugin request ownership", () => {
  it("coalesces automatic contributions and respects stop until explicitly re-enabled", async () => {
    const store = usePlugins.getState();
    apiMock.pluginStart.mockResolvedValue({ ...plugin, status: "running" });
    apiMock.pluginStop.mockResolvedValue(plugin);
    await Promise.all([
      store.startForContribution(plugin.id),
      store.startForContribution(plugin.id),
    ]);
    expect(apiMock.pluginStart).toHaveBeenCalledOnce();
    await store.stop(plugin.id);
    await store.startForContribution(plugin.id);
    expect(store.canStartAutomatically(plugin.id)).toBe(false);
    expect(apiMock.pluginStart).toHaveBeenCalledOnce();
    apiMock.pluginSetEnabled
      .mockResolvedValueOnce({ ...plugin, enabled: false })
      .mockResolvedValueOnce({ ...plugin, enabled: true });
    await store.setEnabled(plugin.id, false);
    await store.setEnabled(plugin.id, true);
    await store.startForContribution(plugin.id);
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(2);
  });
  it("bounds automatic contribution failures across repeated requests", async () => {
    apiMock.pluginStart.mockRejectedValue(new Error("failed"));
    await usePlugins.getState().startForContribution(plugin.id);
    await usePlugins.getState().startForContribution(plugin.id);
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(3);
  });
  it("does not execute against a plugin replaced while permission is pending", async () => {
    native.mockReturnValue(true);
    usePlugins.setState({ items: [{ ...plugin, status: "running", fingerprint: "original" }] });
    const approval = deferred<boolean>();
    ensurePermission.mockReturnValue(approval.promise);
    const input = vi.fn(() => ({ path: "/private/file" }));
    const request = usePlugins.getState().execute(plugin.id, "inspect", input);
    await vi.waitFor(() => expect(ensurePermission).toHaveBeenCalledOnce());
    usePlugins.setState({ items: [{ ...plugin, status: "running", fingerprint: "replacement" }] });
    approval.resolve(true);
    await expect(request).rejects.toThrow();
    expect(input).not.toHaveBeenCalled();
    expect(apiMock.pluginRun).not.toHaveBeenCalled();
  });
  it("does not inspect Node or start execution after permission is denied", async () => {
    native.mockReturnValue(true);
    ensurePermission.mockResolvedValueOnce(false);
    await usePlugins.getState().start(plugin.id);
    expect(ensurePermission).toHaveBeenCalledWith(plugin, expect.any(AbortSignal));
    expect(ensureNode).not.toHaveBeenCalled();
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
  });
  it("never invokes Node setup or an executable startup for pure theme packs", async () => {
    native.mockReturnValue(true);
    const theme = {
      ...plugin,
      runtime: "theme" as const,
      themes: [{ id: "dark", name: "Dark", appearance: "dark" as const, colors: {} }],
    };
    usePlugins.setState({ items: [theme] });
    await usePlugins.getState().start(theme.id);
    expect(ensureNode).not.toHaveBeenCalled();
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    expect(usePlugins.getState().items).toEqual([theme]);
    expect(usePlugins.getState().busyIds).toEqual([]);
  });
  it("does not resurrect an uninstalled plugin from an earlier discovery request", async () => {
    const snapshot = deferred<PluginInfo[]>();
    apiMock.pluginsList.mockReturnValue(snapshot.promise);
    apiMock.pluginUninstall.mockResolvedValue(undefined);
    const refresh = usePlugins.getState().load();
    await usePlugins.getState().uninstall(plugin.id);
    snapshot.resolve([plugin]);
    await refresh;
    expect(usePlugins.getState().items).toEqual([]);
  });

  it("deduplicates starts while Node setup is pending and leaves the runtime unchanged on cancellation", async () => {
    native.mockReturnValue(true);
    const setup = deferred<boolean>();
    ensureNode.mockReturnValue(setup.promise);
    const first = usePlugins.getState().start(plugin.id);
    expect(usePlugins.getState().start(plugin.id)).toBe(first);
    await vi.waitFor(() => expect(ensureNode).toHaveBeenCalledOnce());
    setup.resolve(false);
    await first;
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    expect(usePlugins.getState().items).toEqual([plugin]);
    expect(usePlugins.getState().busyIds).toEqual([]);
  });
  it("keeps another plugin busy when the first operation completes", async () => {
    const first = deferred<PluginInfo>();
    const second = deferred<PluginInfo>();
    apiMock.pluginStart.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const start = usePlugins.getState().start("hello");
    const duplicate = usePlugins.getState().start("hello");
    const other = usePlugins.getState().start("second");
    expect(duplicate).toBe(start);
    expect(usePlugins.getState().busyIds).toEqual(["hello", "second"]);
    await Promise.resolve();
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(2);
    expect(apiMock.pluginStop).not.toHaveBeenCalled();
    first.resolve({ ...plugin, status: "running" });
    await start;
    expect(usePlugins.getState().busyIds).toEqual(["second"]);
    second.resolve({ ...plugin, id: "second", status: "running" });
    await other;
    expect(usePlugins.getState().busyIds).toEqual([]);
    expect(usePlugins.getState().busy).toBeNull();
  });

  it.each(["permission", "node"])(
    "stops while waiting for %s and ignores late approval",
    async (stage) => {
      native.mockReturnValue(true);
      const approval = deferred<boolean>();
      const wait = stage === "permission" ? ensurePermission : ensureNode;
      wait.mockReturnValueOnce(approval.promise);
      const stopped = deferred<PluginInfo>();
      apiMock.pluginStop.mockReturnValueOnce(stopped.promise);
      const start = usePlugins.getState().start(plugin.id);
      await vi.waitFor(() => expect(wait).toHaveBeenCalledOnce());
      const stop = usePlugins.getState().stop(plugin.id);
      expect(stop).not.toBe(start);
      expect(usePlugins.getState().stop(plugin.id)).toBe(stop);
      const signal = wait.mock.calls[0]!.at(-1) as AbortSignal;
      expect(signal.aborted).toBe(true);
      approval.resolve(true);
      await start;
      expect(apiMock.pluginStart).not.toHaveBeenCalled();
      expect(usePlugins.getState().busyIds).toEqual([plugin.id]);
      stopped.resolve(plugin);
      await stop;
      expect(usePlugins.getState().busyIds).toEqual([]);
      expect(toast).not.toHaveBeenCalled();
    },
  );

  it("stops before the start microtask without requesting consent or native activation", async () => {
    native.mockReturnValue(true);
    apiMock.pluginStop.mockResolvedValueOnce(plugin);
    const start = usePlugins.getState().start(plugin.id);
    await usePlugins.getState().stop(plugin.id);
    await start;
    expect(ensurePermission).not.toHaveBeenCalled();
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    expect(apiMock.pluginStop).toHaveBeenCalledOnce();
  });

  it("does not use a native permit that arrives after stop", async () => {
    native.mockReturnValue(true);
    const permit = deferred<{ fingerprint: string; stamp: string }>();
    apiMock.pluginPrepareStart.mockReturnValueOnce(permit.promise);
    apiMock.pluginStop.mockResolvedValueOnce(plugin);
    const start = usePlugins.getState().start(plugin.id);
    await vi.waitFor(() => expect(apiMock.pluginPrepareStart).toHaveBeenCalledOnce());
    await usePlugins.getState().stop(plugin.id);
    permit.resolve({ fingerprint: "package", stamp: "old-boot:1" });
    await start;
    expect(ensureNode).not.toHaveBeenCalled();
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("does not activate stale UI or overwrite a replacement with a cancelled native start response", async () => {
    const old = deferred<PluginInfo>();
    apiMock.pluginStart
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ ...plugin, status: "running" });
    apiMock.pluginStop.mockResolvedValueOnce(plugin);
    const start = usePlugins.getState().start(plugin.id);
    await vi.waitFor(() => expect(apiMock.pluginStart).toHaveBeenCalledOnce());
    await usePlugins.getState().stop(plugin.id);
    await usePlugins.getState().start(plugin.id);
    old.resolve({
      ...plugin,
      status: "failed",
      error: "old initialization failed",
      frontend: { entry: "ui.mjs", sdk: "^0.1.0" },
    });
    await start;
    expect(usePlugins.getState().items[0]?.status).toBe("running");
    expect(frontend.ensure).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(usePlugins.getState().busyIds).toEqual([]);
  });

  it("does not let an older list overwrite a newer snapshot", async () => {
    const older = deferred<PluginInfo[]>();
    const newer = deferred<PluginInfo[]>();
    apiMock.pluginsList.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const first = usePlugins.getState().load();
    const second = usePlugins.getState().load();
    newer.resolve([{ ...plugin, version: "2.0.0" }]);
    await second;
    older.resolve([plugin]);
    await first;
    expect(usePlugins.getState().items[0]?.version).toBe("2.0.0");
  });

  it("preserves newer status events and newly discovered plugins during a list request", async () => {
    const snapshot = deferred<PluginInfo[]>();
    apiMock.pluginsList.mockReturnValue(snapshot.promise);
    const request = usePlugins.getState().load();
    const failed = { ...plugin, status: "failed" as const, error: "crashed" };
    usePlugins.getState().apply(failed);
    usePlugins.getState().apply({ ...plugin, id: "new-plugin" });
    snapshot.resolve([plugin]);
    await request;
    expect(usePlugins.getState().items).toEqual([failed, { ...plugin, id: "new-plugin" }]);
  });

  it("does not replace a pushed failure with an older successful start response", async () => {
    const response = deferred<PluginInfo>();
    apiMock.pluginStart.mockReturnValue(response.promise);
    const request = usePlugins.getState().start("hello");
    await Promise.resolve();
    const failed = { ...plugin, status: "failed" as const, error: "crashed" };
    usePlugins.getState().apply(failed);
    response.resolve({ ...plugin, status: "running" });
    await request;
    expect(usePlugins.getState().items).toEqual([failed]);
    expect(toast).toHaveBeenCalledWith(
      expect.stringContaining("crashed"),
      "error",
      expect.any(Object),
    );
  });

  it("deduplicates reloads and waits for a running command before replacing the runtime", async () => {
    const command = deferred<unknown>();
    const reload = deferred<PluginInfo[]>();
    apiMock.pluginRun.mockReturnValue(command.promise);
    apiMock.pluginReload.mockReturnValue(reload.promise);
    usePlugins.setState({ items: [{ ...plugin, status: "running" }] });
    const run = usePlugins.getState().run("hello", "build");
    const refresh = usePlugins.getState().reload();
    expect(usePlugins.getState().reload()).toBe(refresh);
    expect(usePlugins.getState().load()).toBe(refresh);
    expect(usePlugins.getState().reloading).toBe(true);
    await Promise.resolve();
    expect(apiMock.pluginReload).not.toHaveBeenCalled();
    command.resolve({ ok: true });
    await run;
    await vi.waitFor(() => expect(apiMock.pluginReload).toHaveBeenCalledTimes(1));
    reload.resolve([{ ...plugin, version: "2.0.0" }]);
    await refresh;
    expect(usePlugins.getState().reloading).toBe(false);
    expect(usePlugins.getState().outputs.hello?.text).toContain('"ok": true');
    expect(usePlugins.getState().items[0]?.version).toBe("2.0.0");
  });

  it("keeps a successful install when the subsequent discovery refresh fails", async () => {
    const installed = { ...plugin, id: "installed" };
    apiMock.pluginInstall.mockResolvedValue(installed);
    apiMock.pluginsList.mockRejectedValue(new Error("temporary list failure"));
    const first = usePlugins.getState().install("hello.zip");
    expect(usePlugins.getState().install("hello.zip")).toBe(first);
    expect(await first).toBe(true);
    expect(apiMock.pluginInstall).toHaveBeenCalledTimes(1);
    expect(usePlugins.getState().items).toContainEqual(installed);
  });
});

describe("automatic plugin activation", () => {
  it("starts enabled plugins while excluding disabled, theme and already running packages", async () => {
    usePlugins.setState({
      items: [
        plugin,
        { ...plugin, id: "disabled", enabled: false },
        { ...plugin, id: "theme", runtime: "theme" },
        { ...plugin, id: "running", status: "running" },
      ],
    });
    apiMock.pluginStart.mockResolvedValue({ ...plugin, status: "running" });
    await usePlugins.getState().startEnabled();
    expect(apiMock.pluginStart).toHaveBeenCalledExactlyOnceWith(plugin.id, null);
    expect(toast).not.toHaveBeenCalled();
  });

  it("bounds rejected activation to three attempts with one final error", async () => {
    apiMock.pluginStart.mockRejectedValue(new Error("activation broken"));
    await usePlugins.getState().startEnabled();
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(3);
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("activation broken"),
      "error",
      expect.objectContaining({ onClick: expect.any(Function) }),
    );
    usePlugins.getState().reconcileRuntime(plugin.id);
    await usePlugins.getState().startEnabled();
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(3);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("bounds failed activation states to three attempts with one final error", async () => {
    apiMock.pluginStart.mockResolvedValue({
      ...plugin,
      status: "failed",
      error: "activation broken",
    });
    await usePlugins.getState().startEnabled();
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(3);
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("activation broken"),
      "error",
      expect.objectContaining({ onClick: expect.any(Function) }),
    );
    usePlugins.getState().reconcileRuntime(plugin.id);
    await usePlugins.getState().startEnabled();
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(3);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("stops retrying after a successful second activation", async () => {
    apiMock.pluginStart
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce({ ...plugin, status: "running" });
    await usePlugins.getState().startEnabled();
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(2);
    expect(toast).not.toHaveBeenCalled();
  });

  it.each(["permission", "node"])("does not repeat declined %s setup", async (stage) => {
    native.mockReturnValue(true);
    ensureNode.mockResolvedValue(true);
    if (stage === "permission") ensurePermission.mockResolvedValue(false);
    else ensureNode.mockResolvedValue(false);
    await usePlugins.getState().startEnabled();
    expect(stage === "permission" ? ensurePermission : ensureNode).toHaveBeenCalledOnce();
    usePlugins.getState().reconcileRuntime(plugin.id);
    await usePlugins.getState().startEnabled();
    expect(stage === "permission" ? ensurePermission : ensureNode).toHaveBeenCalledOnce();
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it.each(["stopped", "failed"] as const)(
    "recovers a runtime that becomes %s without duplicate starts",
    async (status) => {
      const result = deferred<PluginInfo>();
      apiMock.pluginStart.mockReturnValue(result.promise);
      setRestoreOnLaunch(plugin.id, true);
      usePlugins.getState().apply({ ...plugin, status });
      usePlugins.getState().reconcileRuntime(plugin.id);
      usePlugins.getState().reconcileRuntime(plugin.id);
      await vi.waitFor(() => expect(apiMock.pluginStart).toHaveBeenCalledOnce());
      result.resolve({ ...plugin, status: "running" });
      await vi.waitFor(() => expect(usePlugins.getState().busyIds).toEqual([]));
      expect(usePlugins.getState().items[0]?.status).toBe("running");
    },
  );

  it("honors manual stop until a manual restart", async () => {
    apiMock.pluginStop.mockResolvedValue(plugin);
    await usePlugins.getState().stop(plugin.id);
    usePlugins.getState().reconcileRuntime(plugin.id);
    await usePlugins.getState().startEnabled();
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    apiMock.pluginStart.mockResolvedValue({ ...plugin, status: "running" });
    await usePlugins.getState().start(plugin.id);
    expect(apiMock.pluginStart).toHaveBeenCalledOnce();
    usePlugins.getState().apply(plugin);
    usePlugins.getState().reconcileRuntime(plugin.id);
    await vi.waitFor(() => expect(apiMock.pluginStart).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(usePlugins.getState().busyIds).toEqual([]));
  });

  it("re-enables a plugin without starting it until a capability is used", async () => {
    apiMock.pluginStop.mockResolvedValue(plugin);
    await usePlugins.getState().stop(plugin.id);
    apiMock.pluginSetEnabled.mockResolvedValue({ ...plugin, enabled: true });
    apiMock.pluginStart.mockResolvedValue({ ...plugin, enabled: true, status: "running" });
    await usePlugins.getState().setEnabled(plugin.id, true);
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    expect(usePlugins.getState().items[0]?.enabled).toBe(true);
  });

  it("cancels recovery when stopped during permission approval", async () => {
    native.mockReturnValue(true);
    const approval = deferred<boolean>();
    ensurePermission.mockReturnValue(approval.promise);
    apiMock.pluginStop.mockResolvedValue(plugin);
    const recovering = usePlugins.getState().startEnabled();
    await vi.waitFor(() => expect(ensurePermission).toHaveBeenCalledOnce());
    await usePlugins.getState().stop(plugin.id);
    approval.resolve(true);
    await recovering;
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("retires old recovery before a new bootstrap generation", async () => {
    const old = deferred<PluginInfo>();
    apiMock.pluginStart
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ ...plugin, status: "running" });
    const recovering = usePlugins.getState().startEnabled();
    await vi.waitFor(() => expect(apiMock.pluginStart).toHaveBeenCalledOnce());
    usePlugins.getState().resetAutomaticRecovery();
    const next = usePlugins.getState().startEnabled();
    old.resolve({ ...plugin, status: "failed", error: "old failure" });
    await Promise.all([recovering, next]);
    expect(apiMock.pluginStart).toHaveBeenCalledTimes(2);
    expect(usePlugins.getState().items[0]?.status).toBe("running");
    expect(toast).not.toHaveBeenCalled();
  });

  it("retries frontend initialization failures even if native status remains running", async () => {
    const ui = {
      ...plugin,
      frontend: { entry: "ui.mjs", sdk: "^0.1.0" },
      status: "running" as const,
    };
    apiMock.pluginStart.mockResolvedValue(ui);
    apiMock.pluginsList.mockResolvedValue([plugin]);
    frontend.ensure.mockRejectedValue(new Error("frontend activation broken"));
    await usePlugins.getState().startEnabled();
    expect(frontend.ensure).toHaveBeenCalledTimes(3);
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("frontend activation broken"),
      "error",
      expect.any(Object),
    );
  });
});
