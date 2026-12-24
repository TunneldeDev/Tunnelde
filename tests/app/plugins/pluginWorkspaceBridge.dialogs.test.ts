import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Host, PluginInfo, SshSession } from "@/lib/api/types";

import {
  pluginWorkspaceSnapshot,
  runPluginWorkspaceRequest,
  wirePluginWorkspaceBridge,
  type PluginWorkspaceRequest,
} from "@/app/plugins/pluginWorkspaceBridge";

import { useDialogs } from "@/store/ui/dialogs";

import { useEditors } from "@/store/editors";

import { useHosts } from "@/store/hosts/hosts";

import { usePlugins } from "@/store/plugins";

import { useSsh } from "@/store/session/ssh";

import { useWorkspace } from "@/store/workspace";

import { useQuickAccess } from "@/store/quickAccess";

import { useStorage } from "@/store/storage";

import { useRestartPrompt } from "@/store/ui/restartPrompt";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  hostsSnapshot: vi.fn(),
  sshSessions: vi.fn(),
  storageRestartPlan: vi.fn(),
  storageStatus: vi.fn(),
  toast: vi.fn(),
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
  cleanups: [] as Array<ReturnType<typeof vi.fn>>,
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));

vi.mock("@/lib/api/ipc", () => ({ api: mocks, isTauri: () => true }));

vi.mock("@/store/ui/toasts", () => ({ toast: mocks.toast }));

vi.mock("@/i18n/i18n", () => ({
  default: { t: (key: string, params?: { name?: string }) => `${key}${params?.name ?? ""}` },
}));

const host = { id: "host-one", name: "Production", host: "example.com" } as Host;

const session = {
  id: "session-one",
  hostId: host.id,
  title: "Production SSH",
} as SshSession;

const request = (method: string, params: Record<string, unknown> = {}): PluginWorkspaceRequest => ({
  requestId: "request-one",
  pluginId: "example.tool",
  method,
  params,
});

const emit = (event: string, payload: unknown) => mocks.handlers.get(event)?.({ payload });

const settle = async () => {
  for (let count = 0; count < 10; count++) await Promise.resolve();
};

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

let cleanup: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.invoke.mockReset().mockResolvedValue(undefined);
  mocks.hostsSnapshot.mockReset().mockResolvedValue({ hosts: [host], groups: [] });
  mocks.sshSessions.mockReset().mockResolvedValue([session]);
  mocks.storageRestartPlan.mockReset().mockResolvedValue(null);
  mocks.storageStatus.mockReset();
  mocks.toast.mockReset();
  mocks.handlers.clear();
  mocks.cleanups.length = 0;
  mocks.listen.mockReset().mockImplementation(async (name, handler) => {
    mocks.handlers.set(name, handler);
    const unlisten = vi.fn(() => mocks.handlers.delete(name));
    mocks.cleanups.push(unlisten);
    return unlisten;
  });
  useWorkspace.setState({
    tabs: [],
    panes: [{ id: "pane-1", tabIds: [], activeId: null }],
    activePaneId: "pane-1",
    activeId: null,
    split: null,
    layout: { kind: "pane", paneId: "pane-1" },
  });
  useHosts.setState({ hosts: [], groups: [], loaded: false });
  useSsh.setState({ sessions: [] });
  useStorage.setState({ status: null, restartPending: false, loading: false, busy: false });
  useRestartPrompt.setState({ open: false, observed: null });
  useEditors.setState({ entries: {} });
  useDialogs.getState().close();
  usePlugins.setState({ items: [{ id: "example.tool", name: "Installed tool" } as PluginInfo] });
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  useDialogs.getState().close();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("plugin dialog and listener lifecycle", () => {
  it("preserves an IPC failure's actual message across the frontend reply", async () => {
    cleanup = await wirePluginWorkspaceBridge();
    mocks.invoke.mockImplementation((name) =>
      name === "plugin_workspace_authorize"
        ? Promise.reject({ code: "validation", message: "pluginSecurity.permissionDenied" })
        : Promise.resolve(),
    );
    emit("plugin://workspace-request", request("ui.showMessage", { message: "Should not run" }));
    await settle();
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.invoke).toHaveBeenCalledWith("plugin_workspace_reply", {
      requestId: "request-one",
      result: null,
      error: "pluginSecurity.permissionDenied",
    });
  });
  it.each(["ui.confirm", "ui.showMessage", "workspace.showQuickAccess"])(
    "does not execute %s when cancellation arrives during authorization",
    async (method) => {
      cleanup = await wirePluginWorkspaceBridge();
      const authorization = deferred<void>();
      mocks.invoke.mockImplementation((name) =>
        name === "plugin_workspace_authorize" ? authorization.promise : Promise.resolve(),
      );
      useQuickAccess.getState().close();
      emit("plugin://workspace-request", request(method, { message: "Continue?", query: ">" }));
      emit("plugin://workspace-cancelled", { requestId: "request-one" });
      authorization.resolve();
      await settle();
      expect(useDialogs.getState().dialog.kind).toBe("none");
      expect(mocks.toast).not.toHaveBeenCalled();
      expect(useQuickAccess.getState().query).toBe(null);
      expect(mocks.invoke).toHaveBeenCalledWith("plugin_workspace_reply", {
        requestId: "request-one",
        result: null,
        error: "requestCancelled",
      });
    },
  );

  it("does not open a late dialog after its bridge is disposed during authorization", async () => {
    cleanup = await wirePluginWorkspaceBridge();
    const authorization = deferred<void>();
    mocks.invoke.mockImplementation((name) =>
      name === "plugin_workspace_authorize" ? authorization.promise : Promise.resolve(),
    );
    emit("plugin://workspace-request", request("ui.confirm", { message: "Continue?" }));
    cleanup();
    authorization.resolve();
    await settle();
    expect(useDialogs.getState().dialog.kind).toBe("none");
    expect(mocks.invoke).toHaveBeenCalledWith("plugin_workspace_reply", {
      requestId: "request-one",
      result: null,
      error: "requestCancelled",
    });
  });

  it.each(["workspace.openHost", "workspace.openFiles", "workspace.openTerminal"])(
    "cancels %s while its metadata lookup is in flight",
    async (method) => {
      cleanup = await wirePluginWorkspaceBridge();
      const metadata = deferred<unknown>();
      if (method === "workspace.openHost") mocks.hostsSnapshot.mockReturnValue(metadata.promise);
      else mocks.sshSessions.mockReturnValue(metadata.promise);
      emit(
        "plugin://workspace-request",
        request(method, { hostId: host.id, sessionId: session.id }),
      );
      await settle();
      emit("plugin://workspace-cancelled", { requestId: "request-one" });
      metadata.resolve(method === "workspace.openHost" ? { hosts: [host], groups: [] } : [session]);
      await settle();
      expect(useWorkspace.getState().tabs).toEqual([]);
      expect(mocks.invoke).toHaveBeenCalledWith("plugin_workspace_reply", {
        requestId: "request-one",
        result: null,
        error: "requestCancelled",
      });
    },
  );

  it("identifies plugin notifications using the installed name", async () => {
    await runPluginWorkspaceRequest(
      request("ui.showMessage", { message: "Done", kind: "success" }),
    );
    expect(mocks.toast).toHaveBeenCalledWith(
      "pluginApi.messageTitleInstalled tool: Done",
      "success",
    );
  });

  it("returns false when the user dismisses a plugin confirmation", async () => {
    const pending = runPluginWorkspaceRequest(request("ui.confirm", { message: "Continue?" }));
    await settle();
    expect(useDialogs.getState().dialog).toMatchObject({
      kind: "confirm",
      title: "pluginApi.confirmTitleInstalled tool",
    });
    useDialogs.getState().close();
    await expect(pending).resolves.toBe(false);
  });

  it("preserves complete multiline tool parameters for a scrollable manual review", async () => {
    const message = `write file\n${"configuration line\n".repeat(9000)}`;
    const pending = runPluginWorkspaceRequest(request("ui.confirm", { message }));
    await settle();
    expect(useDialogs.getState().dialog).toMatchObject({
      kind: "confirm",
      body: message,
      preformatted: true,
    });
    useDialogs.getState().close();
    await expect(pending).resolves.toBe(false);
    await expect(
      runPluginWorkspaceRequest(request("ui.confirm", { message: "x".repeat(220 * 1024 + 1) })),
    ).rejects.toThrow("invalid:message");
  });

  it("does not replace another dialog or remove a later unrelated dialog", async () => {
    useDialogs.getState().openGroup();
    await expect(
      runPluginWorkspaceRequest(request("ui.confirm", { message: "Continue?" })),
    ).rejects.toThrow("dialog.busy");
    useDialogs.getState().close();
    const pending = runPluginWorkspaceRequest(request("ui.confirm", { message: "Continue?" }));
    await settle();
    useDialogs.getState().openGroup();
    await expect(pending).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(useDialogs.getState().dialog.kind).toBe("group");
  });

  it("dismisses only the cancelled runtime request when permissions are revoked", async () => {
    cleanup = await wirePluginWorkspaceBridge();
    const pending = runPluginWorkspaceRequest(request("ui.confirm", { message: "Continue?" }));
    await settle();
    emit("plugin://workspace-cancelled", { requestId: "other-request" });
    expect(useDialogs.getState().dialog.kind).toBe("confirm");
    emit("plugin://workspace-cancelled", { requestId: "request-one" });
    await expect(pending).resolves.toBe(false);
    expect(useDialogs.getState().dialog.kind).toBe("none");
  });

  it("times out and closes its own unanswered confirmation", async () => {
    const pending = runPluginWorkspaceRequest(request("ui.confirm", { message: "Continue?" }));
    await settle();
    await vi.advanceTimersByTimeAsync(55_000);
    await expect(pending).resolves.toBe(false);
    expect(useDialogs.getState().dialog.kind).toBe("none");
  });

  it("closes its pending confirmation when the bridge is disposed and cleans up once", async () => {
    cleanup = await wirePluginWorkspaceBridge();
    const pending = runPluginWorkspaceRequest(request("ui.confirm", { message: "Continue?" }));
    await settle();
    cleanup();
    cleanup();
    await expect(pending).resolves.toBe(false);
    expect(useDialogs.getState().dialog.kind).toBe("none");
    expect(mocks.cleanups.every((fn) => fn.mock.calls.length === 1)).toBe(true);
    cleanup = undefined;
  });

  it("reports failures through the fixed reply command and clears registered listeners", async () => {
    cleanup = await wirePluginWorkspaceBridge();
    emit("plugin://workspace-request", request("unknown"));
    await settle();
    expect(mocks.invoke).toHaveBeenCalledWith("plugin_workspace_reply", {
      requestId: "request-one",
      result: null,
      error: "unknownMethod",
    });
    cleanup();
    cleanup = undefined;
    expect(mocks.cleanups).toHaveLength(3);
    expect(mocks.cleanups.every((fn) => fn.mock.calls.length === 1)).toBe(true);
  });

  it("cleans up successful registrations if another listener fails", async () => {
    mocks.listen.mockImplementation(async (name: string) => {
      if (name === "plugin://workspace-cancelled") throw new Error("registrationFailed");
      const unlisten = vi.fn();
      mocks.cleanups.push(unlisten);
      return unlisten;
    });
    await expect(wirePluginWorkspaceBridge()).rejects.toThrow("registrationFailed");
    expect(mocks.cleanups).toHaveLength(2);
    expect(mocks.cleanups.every((fn) => fn.mock.calls.length === 1)).toBe(true);
  });

  it("refreshes host names and forwards file and history changes to open views", async () => {
    cleanup = await wirePluginWorkspaceBridge();
    useSsh.setState({ sessions: [session] });
    useWorkspace.getState().openHost(host);
    mocks.hostsSnapshot.mockResolvedValue({ hosts: [{ ...host, name: "Renamed" }], groups: [] });
    emit("plugin://domain-changed", { domain: "hosts" });
    await settle();
    expect(useWorkspace.getState().tabs[0]?.title).toBe("Renamed");
    expect(useSsh.getState().sessions.find((item) => item.hostId === host.id)?.title).toBe(
      "Renamed",
    );
    const files = vi.fn();
    const history = vi.fn();
    const forwards = vi.fn();
    window.addEventListener("tunnelde:files-changed", files);
    window.addEventListener("tunnelde:history-changed", history);
    window.addEventListener("tunnelde:forwarding-changed", forwards);
    emit("plugin://domain-changed", { domain: "files", sessionId: session.id });
    emit("plugin://domain-changed", { domain: "history", hostId: "history-host" });
    emit("plugin://domain-changed", { domain: "forwards" });
    expect(files.mock.calls[0]?.[0].detail).toEqual({
      source: { kind: "remote", sessionId: session.id },
      origin: "plugin-api",
    });
    expect(history).toHaveBeenCalledTimes(1);
    expect(forwards).toHaveBeenCalledOnce();
    expect((history.mock.calls[0]![0] as CustomEvent).detail).toEqual({ hostId: "history-host" });
    window.removeEventListener("tunnelde:files-changed", files);
    window.removeEventListener("tunnelde:history-changed", history);
    window.removeEventListener("tunnelde:forwarding-changed", forwards);
  });
});

describe("generic panel API native routing", () => {
  it("never replays native source-window panel methods through coordinator stores", async () => {
    const { panelPresentation } = await import("@/store/workspace/panelPresentation");
    panelPresentation("connections").setState({ preferred: null, open: false });
    const original = pluginWorkspaceSnapshot();
    for (const [method, params] of [
      ["workspace.panels.list", {}],
      ["workspace.panels.observe", { revision: "old" }],
      ["workspace.panels.setPresentation", { panelId: "connections", presentation: "floating" }],
      ["workspace.panels.close", { panelId: "connections" }],
    ] as const) {
      await expect(runPluginWorkspaceRequest(request(method, params))).rejects.toThrow(
        "unknownMethod",
      );
    }
    expect(panelPresentation("connections").getState().open).toBe(false);
    expect(pluginWorkspaceSnapshot()).toEqual(original);
  });
});

it("validates all split IDs before applying one atomic plugin layout resize", async () => {
  useWorkspace.setState({
    layout: {
      kind: "split",
      id: "x",
      direction: "row",
      ratio: 0.5,
      first: {
        kind: "split",
        id: "y",
        direction: "column",
        ratio: 0.5,
        first: { kind: "pane", paneId: "a" },
        second: { kind: "pane", paneId: "b" },
      },
      second: { kind: "pane", paneId: "c" },
    },
  });
  const changed = vi.fn();
  const stop = useWorkspace.subscribe(changed);
  await expect(
    runPluginWorkspaceRequest(
      request("workspace.resizeSplits", { ratios: { x: 0.6, unknown: 0.7 } }),
    ),
  ).rejects.toThrow("split.notFound");
  await expect(
    runPluginWorkspaceRequest(request("workspace.resizeSplits", { ratios: { x: 0.6, y: NaN } })),
  ).rejects.toThrow("invalid:ratio");
  expect(changed).not.toHaveBeenCalled();
  await runPluginWorkspaceRequest(
    request("workspace.resizeSplits", { ratios: { x: 0.6, y: 0.7 } }),
  );
  expect(changed).toHaveBeenCalledTimes(1);
  expect(useWorkspace.getState().layout).toMatchObject({ ratio: 0.6, first: { ratio: 0.7 } });
  stop();
});

it("uses destructive/default-cancel UX for the host force-unmount route only", async () => {
  const pending = runPluginWorkspaceRequest(
    request("__mounts.forceUnmount", { message: "Force unmount?" }),
  );
  await settle();
  expect(useDialogs.getState().dialog).toMatchObject({
    kind: "confirm",
    danger: true,
    focusCancel: true,
    confirmLabel: "mounts.forceUnmountConfirm",
  });
  useDialogs.getState().close();
  await expect(pending).resolves.toBe(false);
  const ordinary = runPluginWorkspaceRequest(
    request("ui.confirm", { message: "Ordinary?", danger: true, focusCancel: true }),
  );
  await settle();
  expect(useDialogs.getState().dialog).toMatchObject({
    danger: false,
    focusCancel: false,
    confirmLabel: "pluginApi.confirm",
  });
  useDialogs.getState().close();
  await expect(ordinary).resolves.toBe(false);
});

it.each(["ui.confirm", "__mounts.forceUnmount"])(
  "%s handles synchronous acceptance, dismissal, replacement, cancellation and disposal",
  async (method) => {
    for (const action of ["accept", "dismiss", "replace", "cancel", "dispose"] as const) {
      const stop = await wirePluginWorkspaceBridge();
      let old: (() => void | Promise<void>) | undefined;
      const unsubscribe = useDialogs.subscribe(({ dialog }) => {
        if (dialog.kind !== "confirm" || old) return;
        old = dialog.onConfirm;
        if (action === "accept") void dialog.onConfirm();
        if (action === "dismiss") useDialogs.getState().close();
        if (action === "replace") useDialogs.getState().openGroup();
        if (action === "cancel") emit("plugin://workspace-cancelled", { requestId: "request-one" });
        if (action === "dispose") stop();
      });
      const pending = runPluginWorkspaceRequest(request(method, { message: "Continue?" }));
      await expect(pending).resolves.toBe(action === "accept");
      unsubscribe();
      expect(useDialogs.getState().dialog.kind).toBe(action === "replace" ? "group" : "none");
      await old?.();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(useDialogs.getState().dialog.kind).toBe(action === "replace" ? "group" : "none");
      stop();
      useDialogs.getState().close();
    }
  },
);
