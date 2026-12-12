import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { DeclarativeNativeView } from "@/features/plugins/views/components/DeclarativeNativeView";
import type { ChatServices } from "@/features/plugins/chat/components/PluginChat";
import type { MountServices } from "@/features/plugins/mounts/components/PluginMounts";
import type { SharedMountServices } from "@/features/plugins/mounts/components/SharedMounts";

const captured = vi.hoisted(() => ({
  mount: undefined as MountServices | undefined,
  shared: undefined as SharedMountServices | undefined,
  chat: undefined as ChatServices | undefined,
}));
const invoke = vi.hoisted(() => vi.fn(async () => null));

vi.mock("@/lib/api/diagnosticInvoke", () => ({ diagnosticInvoke: invoke }));
vi.mock("@/features/plugins/runtime/declarativeSecretDrafts", () => ({
  DeclarativeSecretDraftScope: ({ children }: { children: React.ReactNode }) => children,
  useDeclarativeSecretDraft: () => ["", vi.fn()],
}));
vi.mock("@/features/plugins/views/components/DeclarativePluginView", () => ({
  DeclarativePluginView: ({
    view,
    renderDomainBlock,
  }: {
    view: { blocks: unknown[] } | null;
    renderDomainBlock: (block: unknown) => React.ReactNode;
  }) => (
    <div>
      {view?.blocks.map((block, index) => (
        <div key={index}>{renderDomainBlock(block)}</div>
      ))}
    </div>
  ),
}));
vi.mock("@/features/plugins/mounts/components/PluginMounts", () => ({
  PluginMounts: ({ services }: { services?: MountServices }) => {
    captured.mount = services;
    return <div>mount</div>;
  },
}));
vi.mock("@/features/plugins/mounts/components/SharedMounts", () => ({
  SharedMounts: ({ services }: { services?: SharedMountServices }) => {
    captured.shared = services;
    return <div>shared mount</div>;
  },
}));
vi.mock("@/features/plugins/chat/components/PluginChat", () => ({
  PluginChat: ({ services }: { services?: ChatServices }) => {
    captured.chat = services;
    return <div>chat</div>;
  },
}));
vi.mock("@/lib/session/clipboard", () => ({ copyText: vi.fn() }));

function fixture() {
  const native = {
    open: vi.fn(async () => ({
      token: "attachment",
      pluginId: "sample",
      generation: 4,
      runtimeId: "runtime:8",
      viewId: "main",
      title: "Sample",
      renderer: "json",
      capabilities: {
        hostsRead: true,
        mountsRead: true,
        mountsWrite: true,
        mountsHostDetails: true,
        uiTrusted: true,
      },
    })),
    render: vi.fn(async () => ({
      title: "Sample",
      blocks: [
        { type: "mounts" },
        { type: "sharedMounts" },
        { type: "chat", id: "chat", commands: { send: "send", stop: "stop" } },
      ],
    })),
    run: vi.fn(async () => ({
      type: "chat",
      id: "chat",
      commands: { send: "send", stop: "stop" },
    })),
    call: vi.fn(async (_token: string, method: string) => {
      if (method === "sessions.list") return [{ id: "session", hostId: "host", title: "Host" }];
      if (method === "hosts.snapshot") return { hosts: [{ id: "host", name: "Host" }] };
      if (method === "ui.confirm") return true;
      if (method === "mounts.paths.local.pick") return "/tmp/mount";
      return null;
    }),
    connect: vi.fn(async () => ({ id: "session", hostId: "host", title: "Host" })),
    chatDialog: vi.fn(async () => true),
  };
  const client = { declarativeViews: () => native };
  const record = {
    key: "lease:4",
    panelId: "plugin:sample:main",
    staged: false,
    lease: { panelId: "plugin:sample:main", windowId: "satellite", generation: 4 },
    declarative: {
      panelId: "plugin:sample:main",
      revision: "revision",
      pluginId: "sample",
      runtimeId: "runtime:8",
      generation: 4,
      viewId: "main",
      title: "Sample",
      allowFloating: true,
      renderer: "json",
    },
  };
  return { client, record, native };
}

it("passes exact native services to chat and mount blocks without main-window commands", async () => {
  const f = fixture();
  render(
    <DeclarativeNativeView client={f.client as never} record={f.record as never} visible={false} />,
  );
  await waitFor(() => expect(captured.mount).toBeDefined());
  expect(captured.shared).toBeDefined();
  expect(captured.chat).toBeDefined();

  expect(await captured.mount!.loadSessions()).toHaveLength(1);
  expect(await captured.mount!.call("mounts.list")).toBeNull();
  expect(await captured.shared!.call("mounts.rules.snapshot")).toBeNull();
  expect(await captured.chat!.run("send", { message: "hello" })).toMatchObject({ id: "chat" });
  expect(await captured.chat!.connect!({ id: "host" } as never)).toMatchObject({ id: "session" });
  expect(
    await captured.chat!.confirm({ title: "Confirm", body: "Proceed?", confirmLabel: "OK" }),
  ).toBe(true);

  expect(f.native.call).toHaveBeenCalledWith("attachment", "sessions.list", {}, undefined);
  expect(f.native.connect).toHaveBeenCalledWith("attachment", "host", undefined);
  expect(invoke).not.toHaveBeenCalled();
});

it("routes main-owned chat dialogs through the exact native token and re-renders only after apply", async () => {
  const f = fixture();
  render(<DeclarativeNativeView client={f.client as never} record={f.record as never} />);
  await waitFor(() => expect(captured.chat).toBeDefined());
  const dialog = {
    kind: "config" as const,
    pluginId: "sample",
    viewId: "main",
    managedTargets: false,
    command: "chat.configure",
    commandInput: { sessionId: "session", runId: null, _locale: "en-US" },
    config: {
      profiles: [],
      activeProfileId: "",
      approverProfileId: "",
      mode: "ask" as const,
      scope: { localRoots: [], sessionIds: [], remoteRoots: [] },
    },
  };
  expect(await captured.chat!.openDialog!(dialog)).toMatchObject({ title: "Sample" });
  expect(f.native.chatDialog).toHaveBeenCalledWith("attachment", dialog);
  expect(f.native.render).toHaveBeenCalledTimes(2);
  expect(invoke).not.toHaveBeenCalled();
});
