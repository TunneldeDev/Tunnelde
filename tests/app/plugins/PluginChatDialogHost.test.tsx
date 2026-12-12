import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { PluginChatDialogHost } from "@/app/plugins/PluginChatDialogHost";
import { usePlugins } from "@/store/plugins";
import { plugin as installedPlugin } from "../../fixtures/plugins";
import { chat } from "../../fixtures/pluginChat";

const listenMock = vi.hoisted(() => vi.fn());
const invokeMock = vi.hoisted(() => vi.fn(async () => undefined));
const pickFolder = vi.hoisted(() => vi.fn(async () => null));
const pickExecutable = vi.hoisted(() => vi.fn(async () => null));

vi.mock("@tauri-apps/api/event", () => ({ listen: listenMock }));
vi.mock("@/lib/api/diagnosticInvoke", () => ({ diagnosticInvoke: invokeMock }));
vi.mock("@/lib/api/ipc", () => ({
  api: { pluginPickFolder: pickFolder, pluginPickExecutable: pickExecutable },
}));
vi.mock("@/features/plugins/chat/components/PluginChatConfig", () => ({
  PluginChatConfigDialog: ({
    onSave,
    onClose,
  }: {
    onSave: (draft: Record<string, unknown>) => Promise<boolean>;
    onClose: () => void;
  }) => (
    <div>
      <button
        onClick={() =>
          void onSave({
            ...chat.config!,
            profiles: [{ ...chat.config!.profiles[0], apiKey: "main-only-secret" }],
          })
        }
      >
        save config
      </button>
      <button onClick={onClose}>cancel config</button>
    </div>
  ),
}));
vi.mock("@/features/plugins/commands/components/PluginExecutionDialog", () => ({
  PluginExecutionDialog: ({
    onSave,
    onClose,
  }: {
    onSave: (input: Record<string, unknown>) => Promise<void>;
    onClose: () => void;
  }) => (
    <div>
      <button onClick={() => void onSave({ cwd: "/main/workspace" })}>save execution</button>
      <button onClick={onClose}>cancel execution</button>
    </div>
  ),
}));

beforeEach(() => {
  listenMock.mockReset();
  invokeMock.mockClear();
  usePlugins.setState({
    items: [{ ...installedPlugin, id: "assistant", status: "running", runtimeId: "boot:1" }],
  });
});

function receive() {
  let handler:
    | ((event: { payload: { requestId: string; dialog: Record<string, unknown> } }) => void)
    | undefined;
  listenMock.mockImplementation(async (_event: string, next: typeof handler) => {
    handler = next;
    return vi.fn();
  });
  return () => handler;
}

it("returns only the edited main-window config to the native command bridge", async () => {
  const getHandler = receive();
  render(<PluginChatDialogHost />);
  await waitFor(() => expect(getHandler()).toBeDefined());
  getHandler()!({
    payload: {
      requestId: "config-request",
      dialog: {
        kind: "config",
        pluginId: "assistant",
        viewId: "chat",
        title: "Assistant",
        config: chat.config,
        managedTargets: false,
        command: "ai.configure",
        commandInput: { sessionId: "session-1", runId: null, _locale: "en-US" },
      },
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "save config" }));
  await waitFor(() =>
    expect(invokeMock).toHaveBeenCalledWith("plugin_chat_dialog_reply", {
      requestId: "config-request",
      input: {
        config: expect.objectContaining({
          profiles: [expect.objectContaining({ apiKey: "main-only-secret" })],
        }),
      },
      error: null,
    }),
  );
  await waitFor(() => expect(screen.queryByRole("button", { name: "save config" })).toBeNull());
});

it("cancels with a null overlay and routes execution edits through the same bridge", async () => {
  const getHandler = receive();
  render(<PluginChatDialogHost />);
  await waitFor(() => expect(getHandler()).toBeDefined());
  getHandler()!({
    payload: {
      requestId: "cancel-request",
      dialog: {
        kind: "execution",
        pluginId: "assistant",
        viewId: "chat",
        targetId: "local",
        targetName: "Local",
        apiAssistant: true,
        command: "ai.target",
        commandInput: { sessionId: "session-1", modelId: "provider-1" },
      },
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "cancel execution" }));
  await waitFor(() =>
    expect(invokeMock).toHaveBeenCalledWith("plugin_chat_dialog_reply", {
      requestId: "cancel-request",
      input: null,
      error: null,
    }),
  );

  getHandler()!({
    payload: {
      requestId: "execution-request",
      dialog: {
        kind: "execution",
        pluginId: "assistant",
        viewId: "chat",
        targetId: "local",
        targetName: "Local",
        apiAssistant: true,
        command: "ai.target",
        commandInput: { sessionId: "session-1", modelId: "provider-1" },
      },
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "save execution" }));
  await waitFor(() =>
    expect(invokeMock).toHaveBeenLastCalledWith("plugin_chat_dialog_reply", {
      requestId: "execution-request",
      input: { cwd: "/main/workspace" },
      error: null,
    }),
  );
});

it("rejects a dialog for a plugin that is not running without mounting an editor", async () => {
  usePlugins.setState({ items: [] });
  const getHandler = receive();
  render(<PluginChatDialogHost />);
  await waitFor(() => expect(getHandler()).toBeDefined());
  getHandler()!({
    payload: {
      requestId: "missing",
      dialog: {
        kind: "config",
        pluginId: "missing",
        viewId: "chat",
        managedTargets: false,
        command: "chat.configure",
        commandInput: {},
      },
    },
  });
  await waitFor(() =>
    expect(invokeMock).toHaveBeenCalledWith("plugin_chat_dialog_reply", {
      requestId: "missing",
      input: null,
      error: "plugin.notRunning",
    }),
  );
  expect(screen.queryByRole("button", { name: "save config" })).toBeNull();
});
