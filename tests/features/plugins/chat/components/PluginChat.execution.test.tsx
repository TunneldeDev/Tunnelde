import { usePlugins } from "@/store/plugins";

import { plugin as installedPlugin } from "../../../../fixtures/plugins";

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PluginEvent } from "@/lib/api/types";

import { chat } from "../../../../fixtures/pluginChat";

import { deferred } from "../../../../fixtures/plugins";

const mock = vi.hoisted(() => ({
  run: vi.fn(),
  listen: vi.fn(),
  unlisten: vi.fn(),
  authorize: vi.fn(),
  copy: vi.fn(),
  pickExecutable: vi.fn(),
  pickFolder: vi.fn(),
  renderView: vi.fn(),
}));

vi.mock("@/lib/api/ipc", () => ({
  api: {
    pluginRun: mock.run,
    pluginPickExecutable: mock.pickExecutable,
    pluginPickFolder: mock.pickFolder,
    pluginRenderView: mock.renderView,
  },
  events: { onPluginEvent: mock.listen },
  isTauri: () => true,
}));

vi.mock("@/store/plugins/pluginSecurity", () => ({
  authorizePluginAction: mock.authorize,
  reportPluginExecutionFailure: vi.fn(),
}));

vi.mock("@/lib/session/clipboard", () => ({ copyText: mock.copy }));

import i18n from "@/i18n/i18n";

import { PluginChat } from "@/features/plugins/chat/components/PluginChat";

import { type PluginChatBlock } from "@/lib/plugins/services/pluginChat";

import { useDialogs } from "@/store/ui/dialogs";

let publish: (event: PluginEvent) => void;

beforeEach(async () => {
  usePlugins.setState({
    items: [{ ...installedPlugin, id: "assistant", status: "running", runtimeId: "boot:1" }],
  });
  vi.clearAllMocks();
  await i18n.changeLanguage("en-US");
  mock.run.mockResolvedValue({});
  mock.authorize.mockResolvedValue(true);
  mock.pickExecutable.mockResolvedValue(null);
  mock.pickFolder.mockResolvedValue(null);
  mock.listen.mockImplementation(async (handler) => {
    publish = handler;
    return mock.unlisten;
  });
  useDialogs.getState().close();
});

afterEach(() => vi.useRealTimers());

const emit = (payload: unknown, pluginId = "assistant", generation = 1) =>
  act(() => publish({ pluginId, generation, event: "chat", payload }));
describe("controlled plugin chat", () => {
  it("does not run after the view unmounts while authorization is pending", async () => {
    const permission = deferred<boolean>();
    mock.authorize.mockReturnValueOnce(permission.promise);
    const view = render(<PluginChat pluginId="assistant" viewId="chat" block={chat} />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Cancelled action" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    view.unmount();
    await act(async () => permission.resolve(true));
    expect(mock.run).not.toHaveBeenCalled();
    expect(mock.unlisten).toHaveBeenCalledOnce();
  });

  it("shows approval details and sends only the decision explicitly selected", async () => {
    render(
      <PluginChat
        pluginId="assistant"
        viewId="chat"
        block={{
          ...chat,
          run: { id: "run", status: "waiting", seq: 1 },
          approvals: [
            {
              id: "request",
              tool: "fs.write",
              title: "Write configuration",
              detail: "Changes a local file",
              command: "write config.json",
              risk: "write",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("write config.json")).toBeTruthy();
    expect(mock.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() =>
      expect(mock.run).toHaveBeenCalledWith(
        "assistant",
        "ai.approve",
        expect.objectContaining({ requestId: "request", decision: "deny" }),
        "boot:1",
      ),
    );
  });

  it("requires confirmation before full access and passes the chosen mode on send", async () => {
    render(<PluginChat pluginId="assistant" viewId="chat" block={chat} />);
    fireEvent.click(screen.getByRole("button", { name: "Approval mode" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: i18n.t("pluginChat.modes.full") }));
    const dialog = useDialogs.getState().dialog;
    expect(dialog.kind).toBe("confirm");
    expect(screen.getByRole("button", { name: "Approval mode" }).textContent).toContain(
      i18n.t("pluginChat.modes.ask"),
    );
    await act(async () => {
      if (dialog.kind === "confirm") await dialog.onConfirm();
      useDialogs.getState().close();
    });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Act within scope" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(mock.run).toHaveBeenCalledWith(
        "assistant",
        "ai.send",
        expect.objectContaining({ mode: "full" }),
        "boot:1",
      ),
    );
  });

  it("restores task output without automatically resuming an interrupted task", async () => {
    render(
      <PluginChat
        pluginId="assistant"
        viewId="chat"
        block={{
          ...chat,
          tasks: [
            {
              id: "task",
              runId: "original-run",
              title: "Server check",
              status: "interrupted",
              output: "Saved progress",
              inspection: "Status: completed\nExit code: 0",
              recoverable: true,
            },
          ],
        }}
      />,
    );
    expect(mock.run).not.toHaveBeenCalled();
    expect(screen.getByText("Saved progress")).toBeTruthy();
    const inspected = screen.getByText("Status: completed", { exact: false }).closest("details");
    expect(inspected?.open).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Continue task" }));
    await waitFor(() =>
      expect(mock.run).toHaveBeenCalledWith(
        "assistant",
        "ai.recover",
        expect.objectContaining({ taskId: "task", taskRunId: "original-run", action: "resume" }),
        "boot:1",
      ),
    );
  });

  it("inspects the task's captured run instead of replacing it with the latest conversation run", async () => {
    render(
      <PluginChat
        pluginId="assistant"
        viewId="chat"
        block={{
          ...chat,
          run: { id: "latest-run", status: "failed", seq: 8 },
          tasks: [
            {
              id: "shared-runner",
              runId: "original-run",
              title: "Saved task",
              status: "interrupted",
              output: "",
              recoverable: true,
            },
          ],
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Inspect task" }));
    await waitFor(() =>
      expect(mock.run).toHaveBeenCalledWith(
        "assistant",
        "ai.recover",
        expect.objectContaining({
          taskId: "shared-runner",
          taskRunId: "original-run",
          runId: "latest-run",
          action: "inspect",
        }),
        "boot:1",
      ),
    );
  });

  it("offers one recovery entry for an interrupted run with a recoverable task", () => {
    render(
      <PluginChat
        pluginId="assistant"
        viewId="chat"
        block={{
          ...chat,
          run: { id: "run", status: "interrupted", seq: 1 },
          tasks: [
            {
              id: "task",
              runId: "run",
              title: "Interrupted agent",
              status: "interrupted",
              output: "",
              recoverable: true,
            },
          ],
        }}
      />,
    );
    expect(screen.getAllByRole("button", { name: "Continue task" })).toHaveLength(1);
    expect(mock.run).not.toHaveBeenCalled();
  });

  it("keeps the current running task visible without recovery controls until the run stops", () => {
    const block: PluginChatBlock = {
      ...chat,
      run: { id: "run", status: "running", seq: 1 },
      tasks: [
        {
          id: "task",
          runId: "run",
          title: "Running agent",
          status: "running",
          output: "",
          recoverable: true,
        },
      ],
    };
    const view = render(<PluginChat pluginId="assistant" viewId="chat" block={block} />);
    expect(screen.getByText("Running agent")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue task" })).toBeNull();
    view.rerender(
      <PluginChat
        pluginId="assistant"
        viewId="chat"
        block={{ ...block, run: { id: "run", status: "interrupted", seq: 2 } }}
      />,
    );
    expect(screen.getByRole("button", { name: "Continue task" })).toBeTruthy();
  });

  it("keeps API keys masked, saves them only on explicit configuration and forgets them after closing", async () => {
    render(<PluginChat pluginId="assistant" viewId="chat" block={chat} />);
    fireEvent.click(screen.getByRole("button", { name: "Configure assistant" }));
    const secret = screen.getByLabelText("API key") as HTMLInputElement;
    expect(secret.type).toBe("password");
    expect(secret.autocomplete).toBe("off");
    expect(secret.value).toBe("");
    fireEvent.change(secret, { target: { value: "private-test-key" } });
    expect(mock.run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mock.run).toHaveBeenCalledWith(
        "assistant",
        "ai.configure",
        expect.objectContaining({
          config: expect.objectContaining({
            profiles: [expect.objectContaining({ apiKey: "private-test-key" })],
          }),
        }),
        "boot:1",
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Configure assistant" }));
    expect((screen.getByLabelText("API key") as HTMLInputElement).value).toBe("");
  });

  it("retains each conversation draft while switching sessions and ignores older plugin generations", async () => {
    mock.run.mockImplementation(async (_id, name, input) =>
      name === "ai.session" ? { block: { ...chat, activeSessionId: input.sessionId } } : {},
    );
    render(<PluginChat pluginId="assistant" viewId="chat" block={chat} />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "First draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    fireEvent.click(screen.getByRole("button", { name: "Second conversation" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe(""),
    );
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Second draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Conversation" }));
    fireEvent.click(screen.getByRole("button", { name: "First conversation" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("First draft"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mock.run).toHaveBeenCalledTimes(3));
    const runId = mock.run.mock.calls[2]![2].runId;
    const event = {
      viewId: "chat",
      sessionId: "session-1",
      runId,
      seq: 1,
      type: "delta",
      messageId: "reply",
      delta: "New generation",
    };
    emit(event, "assistant", 2);
    emit({ ...event, seq: 2, delta: " stale data" }, "assistant", 1);
    await act(() => vi.dynamicImportSettled());
    expect(screen.getByText("New generation")).toBeTruthy();
    expect(screen.queryByText(/stale data/)).toBeNull();
  });
});
