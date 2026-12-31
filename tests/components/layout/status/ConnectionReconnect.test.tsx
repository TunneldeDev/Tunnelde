import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { ConnectionDetails } from "@/components/layout/status/ConnectionStatus";
import { reconnectEndedSession } from "@/features/hosts/panel/reconnect";
import { api } from "@/lib/api/ipc";
import type { Host, SshSession } from "@/lib/api/types";
import { connectionPanelModel, ConnectionModelScope } from "@/lib/panels/models/connectionModel";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useSsh } from "@/store/session/ssh";
import { useDialogs } from "@/store/ui/dialogs";
import { useWorkspace } from "@/store/workspace";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/diagnosticInvoke", () => ({ diagnosticInvoke: invoke }));

const host: Host = {
  id: "saved",
  name: "Renamed",
  host: "example.invalid",
  port: 2200,
  username: "qa",
  groupId: null,
  authMethod: "key",
  keyPath: "/private/key",
  favorite: false,
  color: null,
  tags: [],
  note: "private note",
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 1,
  updatedAt: 1,
};
const previous: SshSession = {
  id: "old",
  title: "Original",
  hostId: host.id,
  address: "qa@example.invalid:2200",
  connectedAt: 10,
  cols: 100,
  rows: 24,
  terminal: true,
};
const next = { ...previous, id: "fresh", title: host.name, connectedAt: 99 };
const review = { hostId: host.id, revision: "review" };
const openTerminal = vi.fn();
const settings = useSettings.getState().settings;
const workspace = useWorkspace.getState();
const ssh = useSsh.getState();
const hosts = useHosts.getState();
const reconnect = () => screen.getByRole("button", { name: "Reconnect" });
function end(session: SshSession) {
  useSsh.getState().acceptSession(session);
  useSsh.getState().forget(session.id, "closed");
}
function expand() {
  fireEvent.click(screen.getByText("Recently ended").closest("summary")!);
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useSettings.setState({ settings: { ...settings, hostDirectConnect: true } });
  useHosts.setState({ hosts: [host] });
  useWorkspace.setState({ openTerminal });
  useSsh.setState({
    history: [],
    sessions: [],
    connectingHostIds: [],
    disconnectingSessionIds: [],
  });
  vi.spyOn(api, "markHostUsed").mockResolvedValue(undefined);
  invoke.mockReset();
  openTerminal.mockClear();
  end(previous);
});

afterEach(() => {
  useDialogs.getState().close();
  useWorkspace.setState(workspace);
  useHosts.setState(hosts);
  useSsh.setState(ssh);
  useSettings.setState({ settings });
  vi.restoreAllMocks();
});

it("opens one fresh reviewed terminal without replaying history, even when clicked twice", async () => {
  let finish!: (session: SshSession) => void;
  invoke.mockResolvedValueOnce({ review, jumpHosts: [] }).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<ConnectionDetails />);
  expand();
  const button = reconnect();
  const endedAt = useSsh.getState().history[0]!.endedAt!;
  expect(button.closest("li")!.querySelector("summary time")).toHaveProperty(
    "dateTime",
    new Date(endedAt).toISOString(),
  );
  fireEvent.click(button);
  fireEvent.click(button);
  expect(screen.getByRole("button", { name: "Connecting…" })).toHaveProperty("disabled", true);
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  expect(invoke).toHaveBeenNthCalledWith(1, "connection_review_prepare", { displayed: host });
  expect(invoke).toHaveBeenNthCalledWith(2, "connection_review_connect", {
    review,
    request: { hostId: host.id, cols: 120, rows: 32 },
  });
  await expect(reconnectEndedSession(previous.id)).rejects.toThrow("ssh.sessionBusy");
  expect(connectionPanelModel().history[0]?.reconnect).toBe("connecting");
  await act(async () => finish(next));
  expect(openTerminal).toHaveBeenCalledExactlyOnceWith(next, { replaceHostPreview: true });
  expect(useSsh.getState().sessions).toEqual([next]);
  expect(useSsh.getState().history.map((entry) => entry.session.id)).toEqual(["fresh", "old"]);
  expect(reconnect()).toHaveProperty("disabled", false);
});

it("respects sign-in preferences and never replaces an existing dialog", async () => {
  useSettings.setState({ settings: { ...settings, hostDirectConnect: false } });
  render(<ConnectionDetails />);
  expand();
  fireEvent.click(reconnect());
  expect(useDialogs.getState().dialog).toMatchObject({ kind: "connect", host, after: "terminal" });
  await expect(reconnectEndedSession(previous.id)).rejects.toThrow("dialog.busy");
  expect(invoke).not.toHaveBeenCalled();
  expect(openTerminal).not.toHaveBeenCalled();
});

it("returns a trust failure to the regular prompt and allows another attempt after cancellation", async () => {
  invoke
    .mockResolvedValueOnce({ review, jumpHosts: [] })
    .mockRejectedValueOnce(new Error("ssh.hostKeyUntrusted"));
  render(<ConnectionDetails />);
  expand();
  fireEvent.click(reconnect());
  await waitFor(() =>
    expect(useDialogs.getState().dialog).toMatchObject({
      kind: "connect",
      host,
      after: "terminal",
      error: expect.any(String),
    }),
  );
  expect(openTerminal).not.toHaveBeenCalled();
  useDialogs.getState().close();
  invoke.mockResolvedValueOnce({ review, jumpHosts: [] }).mockResolvedValueOnce(next);
  fireEvent.click(reconnect());
  await waitFor(() => expect(openTerminal).toHaveBeenCalledOnce());
});

it("keeps a different dialog opened while a direct reconnect was in flight", async () => {
  let fail!: (error: Error) => void;
  invoke.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  await reconnectEndedSession(previous.id);
  useDialogs.getState().openGroup();
  fail(new Error("ssh.passwordRequired"));
  await waitFor(() => expect(useSsh.getState().connectingHostIds).toEqual([]));
  expect(useDialogs.getState().dialog.kind).toBe("group");
  expect(openTerminal).not.toHaveBeenCalled();
});

it("omits non-terminal, dedicated, temporary, live, removed and retargeted sessions", async () => {
  for (const purpose of ["forwarding", "mounts", "proxy"])
    end({ ...previous, id: purpose, purpose });
  end({ ...previous, id: "background", terminal: false });
  end({ ...previous, id: "temporary", hostId: "source:plugin" });
  useSsh.getState().acceptSession({ ...previous, id: "alive" });
  render(<ConnectionDetails />);
  expand();
  expect(screen.getAllByRole("button", { name: "Reconnect" })).toHaveLength(1);
  for (const id of ["background", "forwarding", "mounts", "proxy", "temporary", "alive", "missing"])
    await expect(reconnectEndedSession(id)).rejects.toThrow("ssh.connectionChanged");
  for (const change of [
    { host: "elsewhere.invalid" },
    { port: 22 },
    { username: "other" },
    { protocol: "rdp" as const },
    { id: "different" },
    { source: { pluginId: "a", pluginName: "A", id: "b", entryId: "c", label: "C" } },
    null,
  ]) {
    act(() => useHosts.setState({ hosts: change ? [{ ...host, ...change }] : [] }));
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
    await expect(reconnectEndedSession(previous.id)).rejects.toThrow("ssh.connectionChanged");
  }
  expect(invoke).not.toHaveBeenCalled();
});

it("rechecks the live history and destination after revealing main for a satellite", async () => {
  await expect(
    reconnectEndedSession(previous.id, async () => {
      useHosts.setState({ hosts: [{ ...host, port: 2210 }] });
    }),
  ).rejects.toThrow("ssh.connectionChanged");
  useHosts.setState({ hosts: [host] });
  await expect(
    reconnectEndedSession(previous.id, async () => {
      useSsh.setState({ history: [] });
    }),
  ).rejects.toThrow("ssh.connectionChanged");
  expect(invoke).not.toHaveBeenCalled();
});

it("projects only availability to satellite rows and relays just the ended ID", async () => {
  const model = connectionPanelModel();
  expect(model.hosts).toEqual([{ id: host.id, name: host.name }]);
  expect(JSON.stringify(model)).not.toMatch(/private note|private\/key|authMethod/);
  useSsh.setState({ history: [] });
  useHosts.setState({ hosts: [] });
  const relay = vi.fn().mockResolvedValue(undefined);
  render(
    <ConnectionModelScope
      model={model}
      reconnect={relay}
      disconnect={vi.fn()}
      disconnectMany={vi.fn()}
    >
      <ConnectionDetails />
    </ConnectionModelScope>,
  );
  expand();
  fireEvent.click(reconnect());
  await waitFor(() => expect(relay).toHaveBeenCalledExactlyOnceWith("old"));
  expect(invoke).not.toHaveBeenCalled();
});
