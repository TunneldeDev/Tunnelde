import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { PluginChatConnectHost } from "@/app/plugins/PluginChatConnectHost";
import { useHosts } from "@/store/hosts/hosts";

const listenMock = vi.hoisted(() => vi.fn());
const invokeMock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@tauri-apps/api/event", () => ({ listen: listenMock }));
vi.mock("@/lib/api/diagnosticInvoke", () => ({ diagnosticInvoke: invokeMock }));
vi.mock("@/features/connect/ConnectDialog", () => ({
  ConnectDialog: ({
    onConnected,
    onClose,
  }: {
    onConnected: (session: unknown) => void;
    onClose: () => void;
  }) => (
    <div>
      <button onClick={() => onConnected({ id: "session", hostId: "host" })}>connect</button>
      <button onClick={onClose}>close</button>
    </div>
  ),
}));

const host = {
  id: "host",
  groupId: null,
  name: "Host",
  host: "example.com",
  port: 22,
  username: "user",
  authMethod: "agent",
  keyPath: null,
  favorite: false,
  color: null,
  tags: [],
  note: null,
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 0,
  updatedAt: 0,
};

beforeEach(() => {
  listenMock.mockReset();
  invokeMock.mockClear();
  useHosts.setState({ hosts: [host] as never });
});

it("replies with the reviewed main-window session and never forwards credentials", async () => {
  let receive: ((event: { payload: { requestId: string; hostId: string } }) => void) | undefined;
  listenMock.mockImplementation(async (_event: string, handler: typeof receive) => {
    receive = handler;
    return vi.fn();
  });
  render(<PluginChatConnectHost />);
  await waitFor(() => expect(receive).toBeDefined());
  receive!({ payload: { requestId: "request", hostId: "host" } });
  fireEvent.click(await screen.findByRole("button", { name: "connect" }));
  await waitFor(() =>
    expect(invokeMock).toHaveBeenCalledWith("plugin_chat_connect_reply", {
      requestId: "request",
      session: { id: "session", hostId: "host" },
      error: null,
    }),
  );
});

it("rejects a missing host without mounting a prompt", async () => {
  useHosts.setState({ hosts: [] });
  let receive: ((event: { payload: { requestId: string; hostId: string } }) => void) | undefined;
  listenMock.mockImplementation(async (_event: string, handler: typeof receive) => {
    receive = handler;
    return vi.fn();
  });
  render(<PluginChatConnectHost />);
  await waitFor(() => expect(receive).toBeDefined());
  receive!({ payload: { requestId: "missing", hostId: "missing" } });
  await waitFor(() =>
    expect(invokeMock).toHaveBeenCalledWith("plugin_chat_connect_reply", {
      requestId: "missing",
      session: null,
      error: "plugin.chat.hostUnavailable",
    }),
  );
  expect(screen.queryByRole("button", { name: "connect" })).toBeNull();
});
