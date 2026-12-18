import { expect, it, vi } from "vitest";
import { createNativeDeclarativeClient } from "@/lib/plugins/views/declarativeNative";
const descriptor = {
  panelId: "plugin:sample:files",
  revision: "approval",
  pluginId: "sample",
  runtimeId: "runtime:8",
  generation: 4,
  viewId: "files",
  title: "Sample",
  allowFloating: true,
  renderer: "json" as const,
};
const record = {
  key: "lease:4",
  staged: false,
  lease: { panelId: descriptor.panelId, windowId: "main", generation: 4 },
};
function fixture(windowId = "main") {
  const invoke = vi.fn(async (_command: string, _args: unknown) => {
    if ((_args as { request: { action: string } }).request.action === "registerDeclarativeAdapter")
      return descriptor;
    if ((_args as { request: { action: string } }).request.action === "openDeclarative")
      return {
        token: "attachment",
        pluginId: "sample",
        generation: 4,
        runtimeId: "runtime:8",
        viewId: "files",
        title: "Sample",
        renderer: "json",
      };
    if ((_args as { request: { action: string } }).request.action === "renderDeclarative")
      return { title: "Tool", blocks: [] };
    if ((_args as { request: { action: string } }).request.action === "readDeclarativeSecret")
      return "private-secret";
    return null;
  });
  const client = createNativeDeclarativeClient(
    { windowId, document: "exact-document" },
    { invoke: invoke as never, report: vi.fn() },
  );
  return { client, invoke };
}
it("registers and opens JSON presentation without frontend module or activation metadata", async () => {
  const f = fixture();
  expect(await f.client.registerAdapter("sample", "runtime:8", "files")).toEqual(descriptor);
  expect(await f.client.open(record, descriptor)).toMatchObject({ renderer: "json" });
  expect(await f.client.render(record, "en-US")).toEqual({ title: "Tool", blocks: [] });
  expect(
    f.invoke.mock.calls.map(([, args]) => (args as { request: { action: string } }).request.action),
  ).toEqual(["registerDeclarativeAdapter", "openDeclarative", "renderDeclarative"]);
  for (const [, args] of f.invoke.mock.calls) {
    expect(args).not.toHaveProperty("windowId");
    expect(args).not.toHaveProperty("activation");
    expect(args).not.toHaveProperty("permissions");
  }
  f.client.dispose();
  await expect(f.client.render(record, "en-US")).rejects.toThrow("disposed");
  expect(
    f.invoke.mock.calls.filter(
      ([, args]) => (args as { request: { action: string } }).request.action === "closeDeclarative",
    ),
  ).toHaveLength(1);
});
it("is coordinator-only for admission and snapshots target leases before IPC", async () => {
  const satellite = fixture("satellite");
  await expect(satellite.client.registerAdapter("sample", "runtime:8", "files")).rejects.toThrow(
    "coordinatorRequired",
  );
  expect(satellite.invoke).not.toHaveBeenCalled();
  satellite.client.dispose();
  const f = fixture();
  const mutable = {
    ...record,
    lease: { ...record.lease },
  };
  const pending = f.client.render(mutable, "en-US");
  mutable.lease.generation = 99;
  await pending;
  expect(f.invoke).toHaveBeenLastCalledWith("panel_window_plugin_view", {
    document: "exact-document",
    request: {
      action: "renderDeclarative",
      target: {
        kind: "owned",
        lease: { panelId: descriptor.panelId, windowId: "main", generation: 4 },
      },
      locale: "en-US",
    },
  });
  f.client.dispose();
});
it("keeps declarative form secrets on the exact native target and out of capsules", async () => {
  const f = fixture();
  expect(await f.client.readSecret(record, "tool:token")).toBe("private-secret");
  await f.client.writeSecret(record, "tool:token", "private-draft");
  expect(f.invoke.mock.calls.slice(-2)).toEqual([
    [
      "panel_window_plugin_view",
      {
        document: "exact-document",
        request: {
          action: "readDeclarativeSecret",
          target: {
            kind: "owned",
            lease: { panelId: descriptor.panelId, windowId: "main", generation: 4 },
          },
          key: "tool:token",
        },
      },
    ],
    [
      "panel_window_plugin_view",
      {
        document: "exact-document",
        request: {
          action: "writeDeclarativeSecret",
          target: {
            kind: "owned",
            lease: { panelId: descriptor.panelId, windowId: "main", generation: 4 },
          },
          key: "tool:token",
          value: "private-draft",
        },
      },
    ],
  ]);
  f.client.dispose();
});

it("routes declarative mount calls and chat connection prompts through the exact native token", async () => {
  const f = fixture();
  const opened = await f.client.open(record, descriptor);
  f.invoke.mockImplementation((async (_command: string, args: unknown) => {
    const request = (args as { request: { action: string } }).request;
    if (request.action === "prepareCall") return "request-1";
    if (request.action === "call") return { items: [] };
    if (request.action === "cancelCall") return true;
    if (request.action === "chatConnect") return { id: "session-1", hostId: "host" };
    if (request.action === "chatDialog") return true;
    return null;
  }) as never);
  expect(await f.client.call(opened.token, "mounts.list")).toEqual({ items: [] });
  expect(await f.client.connect(opened.token, "host")).toMatchObject({ id: "session-1" });
  expect(
    await f.client.chatDialog(opened.token, {
      kind: "execution",
      pluginId: "sample",
      viewId: "files",
      targetId: "local",
      targetName: "Local",
      apiAssistant: true,
      command: "chat.target",
      commandInput: { sessionId: "session-1" },
    }),
  ).toBe(true);
  const actions = f.invoke.mock.calls.map(
    ([, args]) => (args as { request: { action: string } }).request.action,
  );
  expect(actions).toContain("prepareCall");
  expect(actions).toContain("call");
  expect(actions).toContain("cancelCall");
  expect(actions).toContain("chatConnect");
  expect(actions).toContain("chatDialog");
  for (const [, args] of f.invoke.mock.calls.slice(-5)) {
    const request = (args as { request: Record<string, unknown> }).request;
    expect(request.token).toBe("attachment");
  }
  f.client.dispose();
});
