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
  it("reviews every exact installed dependency before capturing admission or requesting Node", async () => {
    native.mockReturnValue(true);
    const dependency = {
      ...plugin,
      id: "shared",
      name: "Shared",
      fingerprint: "shared-bytes",
      runtime: "node" as const,
    };
    const root = { ...plugin, fingerprint: "root-bytes", runtime: "declarative" as const };
    usePlugins.setState({ items: [root, dependency] });
    apiMock.pluginActivationPlan.mockResolvedValueOnce({
      root: root.id,
      packages: [dependency, root],
    });
    const approval = deferred<boolean>();
    ensurePermission.mockReturnValueOnce(approval.promise);
    ensureNode.mockResolvedValueOnce(true);
    apiMock.pluginStart.mockResolvedValueOnce({ ...root, status: "running" });
    const pending = usePlugins.getState().start(root.id);
    await vi.waitFor(() =>
      expect(ensurePermission).toHaveBeenCalledWith(dependency, expect.any(AbortSignal)),
    );
    expect(apiMock.pluginPrepareStart).not.toHaveBeenCalled();
    expect(ensureNode).not.toHaveBeenCalled();
    approval.resolve(true);
    await pending;
    expect(ensurePermission).toHaveBeenNthCalledWith(2, root, expect.any(AbortSignal));
    expect(apiMock.pluginPrepareStart).toHaveBeenCalledWith(root.id, "root-bytes", [
      { id: "shared", fingerprint: "shared-bytes" },
      { id: root.id, fingerprint: "root-bytes" },
    ]);
    expect(ensureNode).toHaveBeenCalledOnce();
    expect(apiMock.pluginStart).toHaveBeenCalledOnce();
  });

  it("does not request Node or start any plugin after a dependency approval is denied", async () => {
    native.mockReturnValue(true);
    apiMock.pluginActivationPlan.mockResolvedValueOnce({
      root: plugin.id,
      packages: [{ ...plugin, id: "shared" }, plugin],
    });
    ensurePermission.mockResolvedValueOnce(false);
    await usePlugins.getState().start(plugin.id);
    expect(ensurePermission).toHaveBeenCalledOnce();
    expect(apiMock.pluginPrepareStart).not.toHaveBeenCalled();
    expect(ensureNode).not.toHaveBeenCalled();
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
  });

  it("does not mint a permit when the native dependency graph changed during review", async () => {
    native.mockReturnValue(true);
    apiMock.pluginPrepareStart.mockRejectedValueOnce({
      code: "validation",
      message: "pluginSecurity.changed",
    });
    await usePlugins.getState().start(plugin.id);
    expect(ensureNode).not.toHaveBeenCalled();
    expect(apiMock.pluginStart).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledOnce();
  });

  it("does not reopen approval when the authoritative plan arrives after stop", async () => {
    native.mockReturnValue(true);
    const plan = deferred<{ root: string; packages: PluginInfo[] }>();
    apiMock.pluginActivationPlan.mockReturnValueOnce(plan.promise);
    apiMock.pluginStop.mockResolvedValueOnce(plugin);
    const pending = usePlugins.getState().start(plugin.id);
    await vi.waitFor(() => expect(apiMock.pluginActivationPlan).toHaveBeenCalledOnce());
    await usePlugins.getState().stop(plugin.id);
    plan.resolve({ root: plugin.id, packages: [plugin] });
    await pending;
    expect(ensurePermission).not.toHaveBeenCalled();
    expect(apiMock.pluginPrepareStart).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("recovers failed and removed runtimes without repeatedly activating an obsolete module", async () => {
    const ui = {
      ...plugin,
      status: "running" as const,
      frontend: { entry: "ui.mjs", sdk: "^0.1.0" },
    };
    usePlugins.setState({ items: [ui, { ...ui, id: "removed" }] });
    const failed = {
      ...ui,
      status: "failed" as const,
      runtimeId: null,
      error: "activation failed",
    };
    apiMock.pluginsList.mockResolvedValueOnce([failed]);
    await usePlugins.getState().refreshActivation();
    expect(usePlugins.getState().items).toEqual([failed]);
  });

  it("recovers an activation event while start is pending and reload waits for that start", async () => {
    const ui = { ...plugin, frontend: { entry: "ui.mjs", sdk: "^0.1.0" } };
    usePlugins.setState({ items: [ui] });
    const started = deferred<PluginInfo>();
    apiMock.pluginStart.mockReturnValueOnce(started.promise);
    const starting = usePlugins.getState().start(ui.id);
    await vi.waitFor(() => expect(apiMock.pluginStart).toHaveBeenCalledOnce());
    const reloading = usePlugins.getState().reload();
    const running = { ...ui, status: "running" as const };
    apiMock.pluginsList.mockResolvedValueOnce([running]);
    await usePlugins.getState().refreshActivation({ id: ui.id, runtimeId: "boot:1" });
    expect(usePlugins.getState().items).toEqual([running]);
    expect(apiMock.pluginReload).not.toHaveBeenCalled();
    apiMock.pluginReload.mockResolvedValueOnce([running]);
    started.resolve(running);
    await starting;
    await reloading;
    expect(frontend.ensure).toHaveBeenCalledWith(running);
  });

  it.each(["failed", "replacement", "removed"])(
    "does not overwrite a newer %s state with an activation snapshot",
    async (change) => {
      const snapshot = deferred<PluginInfo[]>();
      apiMock.pluginsList.mockReturnValueOnce(snapshot.promise);
      const pending = usePlugins
        .getState()
        .refreshActivation({ id: plugin.id, runtimeId: "boot:1" });
      const current: PluginInfo = {
        ...plugin,
        status: change === "failed" ? "failed" : "running",
        runtimeId: change === "replacement" ? "boot:2" : null,
      };
      if (change === "removed") {
        apiMock.pluginUninstall.mockResolvedValueOnce(undefined);
        await usePlugins.getState().uninstall(plugin.id);
      } else usePlugins.getState().apply(current);
      snapshot.resolve([
        { ...plugin, status: "running", frontend: { entry: "ui.mjs", sdk: "^0.1.0" } },
      ]);
      await pending;
      expect(usePlugins.getState().items).toEqual(change === "removed" ? [] : [current]);
    },
  );

  it("only restores the exact requested running frontend and skips pending stops", async () => {
    const ui = {
      ...plugin,
      status: "running" as const,
      frontend: { entry: "ui.mjs", sdk: "^0.1.0" },
    };
    apiMock.pluginsList.mockResolvedValue([ui, { ...ui, id: "other" }]);
    await usePlugins.getState().refreshActivation({ id: plugin.id, runtimeId: "boot:wrong" });
    expect(usePlugins.getState().items).toEqual([plugin]);
    const stopped = deferred<PluginInfo>();
    apiMock.pluginStop.mockReturnValueOnce(stopped.promise);
    const stopping = usePlugins.getState().stop(plugin.id);
    await usePlugins.getState().refreshActivation({ id: plugin.id, runtimeId: "boot:1" });
    expect(usePlugins.getState().items).toEqual([plugin]);
    stopped.resolve(plugin);
    await stopping;
  });

  it("stops a command while consent is pending and never builds input after late approval", async () => {
    native.mockReturnValue(true);
    usePlugins.setState({ items: [{ ...plugin, status: "running" }] });
    const permission = deferred<boolean>();
    ensurePermission.mockReturnValueOnce(permission.promise);
    apiMock.pluginStop.mockResolvedValueOnce(plugin);
    const input = vi.fn(() => ({ secret: "private" }));
    const operation = usePlugins.getState().execute(plugin.id, "inspect", input);
    const rejected = expect(operation).rejects.toThrow("plugin.invocation.cancelled");
    await vi.waitFor(() => expect(ensurePermission).toHaveBeenCalledOnce());
    await usePlugins.getState().stop(plugin.id);
    await rejected;
    expect(apiMock.pluginStop).toHaveBeenCalledOnce();
    permission.resolve(true);
    await Promise.resolve();
    expect(input).not.toHaveBeenCalled();
    expect(apiMock.pluginRun).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("discards an old runtime result after stop and same-package restart without clearing the new operation", async () => {
    usePlugins.setState({ items: [{ ...plugin, status: "running" }] });
    const oldCommand = deferred<unknown>();
    const newCommand = deferred<unknown>();
    apiMock.pluginRun
      .mockReturnValueOnce(oldCommand.promise)
      .mockReturnValueOnce(newCommand.promise);
    apiMock.pluginStop.mockResolvedValueOnce(plugin);
    const old = usePlugins.getState().run(plugin.id, "old");
    await vi.waitFor(() => expect(apiMock.pluginRun).toHaveBeenCalledOnce());
    await usePlugins.getState().stop(plugin.id);
    await old;
    usePlugins.getState().apply({ ...plugin, status: "running", runtimeId: "boot:2" });
    const current = usePlugins.getState().run(plugin.id, "new");
    await vi.waitFor(() => expect(apiMock.pluginRun).toHaveBeenCalledTimes(2));
    expect(apiMock.pluginRun.mock.calls[0]?.[3]).toBe("boot:1");
    expect(apiMock.pluginRun.mock.calls[1]?.[3]).toBe("boot:2");
    oldCommand.resolve({ text: "old output" });
    await Promise.resolve();
    expect(usePlugins.getState().outputs[plugin.id]).toBeUndefined();
    expect(usePlugins.getState().commandingIds).toEqual([plugin.id]);
    newCommand.resolve({ text: "new output" });
    await current;
    expect(usePlugins.getState().outputs[plugin.id]?.text).toBe("new output");
  });

  it("captures execution identity before the operation microtask, including same-package replacement", async () => {
    usePlugins.setState({ items: [{ ...plugin, status: "running" }] });
    const input = vi.fn(() => ({}));
    const operation = usePlugins.getState().execute(plugin.id, "inspect", input);
    usePlugins.getState().apply({ ...plugin, status: "running", runtimeId: "boot:2" });
    await expect(operation).rejects.toThrow("plugin.invocation.cancelled");
    expect(input).not.toHaveBeenCalled();
    expect(apiMock.pluginRun).not.toHaveBeenCalled();
  });

  it("never falls back to an unbound native command when runtime identity is missing", async () => {
    native.mockReturnValue(true);
    usePlugins.setState({ items: [{ ...plugin, status: "running", runtimeId: null }] });
    await expect(usePlugins.getState().execute(plugin.id, "inspect", () => ({}))).rejects.toThrow(
      "pluginSecurity.changed",
    );
    expect(apiMock.pluginRun).not.toHaveBeenCalled();
  });

  it("starts a pure frontend without Node and stops its backend if activation fails", async () => {
    native.mockReturnValue(true);
    const ui = {
      ...plugin,
      runtime: "frontend" as const,
      frontend: { entry: "ui/index.mjs", sdk: "^0.1.0" },
    };
    usePlugins.setState({ items: [ui] });
    apiMock.pluginStart.mockResolvedValueOnce({ ...ui, status: "running" });
    apiMock.pluginsList.mockResolvedValueOnce([{ ...ui, status: "failed" }]);
    frontend.ensure.mockRejectedValueOnce(new Error("plugin.frontend.missingActivate"));
    await usePlugins.getState().start(plugin.id);
    expect(ensurePermission).toHaveBeenCalledWith(ui, expect.any(AbortSignal));
    expect(ensureNode).not.toHaveBeenCalled();
    expect(apiMock.pluginStop).not.toHaveBeenCalled();
    expect(apiMock.pluginsList).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith(
      expect.stringContaining("activate"),
      "error",
      expect.any(Object),
    );
  });
  it("reports an unknown plugin startup validation error and opens its plugin details", async () => {
    apiMock.pluginStart.mockRejectedValueOnce({
      code: "validation",
      message: "plugin.spawn: executable missing",
    });
    await usePlugins.getState().start(plugin.id);
    expect(toast).toHaveBeenCalledWith(
      expect.stringContaining("executable missing"),
      "error",
      expect.objectContaining({ label: expect.any(String), onClick: expect.any(Function) }),
    );
    const { useWorkspace } = await import("@/store/workspace");
    const open = vi.spyOn(useWorkspace.getState(), "openPluginDetail");
    const action = vi.mocked(toast).mock.calls.at(-1)?.[2];
    await action?.onClick();
    expect(open).toHaveBeenCalledWith("local", plugin.id, plugin.name, { preview: false });
    open.mockRestore();
  });
  it("reports initialization failure returned as plugin state", async () => {
    apiMock.pluginStart.mockResolvedValueOnce({
      ...plugin,
      status: "failed",
      error: "plugin.error: Invalid saved configuration",
    });
    await usePlugins.getState().start(plugin.id);
    expect(toast).toHaveBeenCalledWith(
      expect.stringContaining("Invalid saved configuration"),
      "error",
      expect.any(Object),
    );
    expect(usePlugins.getState().items[0]?.status).toBe("failed");
  });
  it("does not construct command input or invoke a plugin before permission is granted", async () => {
    native.mockReturnValue(true);
    usePlugins.setState({ items: [{ ...plugin, status: "running" }] });
    const approval = deferred<boolean>();
    ensurePermission.mockReturnValue(approval.promise);
    const input = vi.fn(() => ({ path: "/private/file" }));
    const request = usePlugins.getState().execute(plugin.id, "inspect", input);
    await vi.waitFor(() => expect(ensurePermission).toHaveBeenCalledOnce());
    expect(input).not.toHaveBeenCalled();
    expect(apiMock.pluginRun).not.toHaveBeenCalled();
    approval.resolve(false);
    await expect(request).rejects.toThrow("plugin.permissionDenied");
    expect(input).not.toHaveBeenCalled();
    expect(apiMock.pluginRun).not.toHaveBeenCalled();
  });
});
