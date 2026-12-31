import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SshSession } from "@/lib/api/types";

const { apiMock, closeSession, forgetMonitor, renameHost } = vi.hoisted(() => ({
  apiMock: {
    sshConnect: vi.fn(),
    sshDisconnect: vi.fn(),
    sshSessions: vi.fn(),
    markHostUsed: vi.fn(),
  },
  closeSession: vi.fn(),
  forgetMonitor: vi.fn(),
  renameHost: vi.fn(),
}));
vi.mock("@/lib/api/ipc", () => ({ api: apiMock }));
vi.mock("@/store/workspace", () => ({
  useWorkspace: { getState: () => ({ closeSession, renameHost }) },
}));
vi.mock("@/store/monitor/monitor", () => ({ useMonitor: { getState: () => ({ forget: forgetMonitor }) } }));
vi.mock("@/store/ui/toasts", () => ({ toast: vi.fn() }));
import { useSsh } from "@/store/session/ssh";

const session: SshSession = {
  id: "ssh-1",
  hostId: "host-1",
  title: "server",
  address: "user@server:22",
  cols: 80,
  rows: 24,
  connectedAt: 0,
};
const request = { hostId: "host-1", password: null, passphrase: null, cols: 80, rows: 24 };

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.markHostUsed.mockResolvedValue(undefined);
  useSsh.setState({
    sessions: [session],
    history: [],
    connectingHostId: null,
    connectingHostIds: [],
    disconnectingSessionIds: [],
  });
});

describe("SSH session lifecycle", () => {
  it("deduplicates one reviewed prompt without sharing a connection with a different prompt", async () => {
    let finish!: (session: SshSession) => void;
    const acquire = vi.fn(
      () =>
        new Promise<SshSession>((resolve) => {
          finish = resolve;
        }),
    );
    const next = vi.fn().mockResolvedValue({ ...session, id: "new-prompt" });
    const first = useSsh
      .getState()
      .connect(request, undefined, { key: "first-review", connect: acquire });
    const duplicate = useSsh
      .getState()
      .connect(request, undefined, { key: "first-review", connect: acquire });
    expect(first).toBe(duplicate);
    await useSsh.getState().connect(request, undefined, { key: "second-review", connect: next });
    expect(useSsh.getState().connectingHostIds).toContain(request.hostId);
    expect(apiMock.sshConnect).not.toHaveBeenCalled();
    finish(session);
    await first;
    expect(acquire).toHaveBeenCalledExactlyOnceWith(request);
    expect(useSsh.getState().connectingHostIds).toEqual([]);
    expect(useSsh.getState().sessions.map((session) => session.id)).toContain("new-prompt");
  });
  it("publishes a native-accepted session synchronously and fences an older refresh", async () => {
    let resolveSnapshot!: (sessions: SshSession[]) => void;
    apiMock.sshSessions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSnapshot = resolve;
        }),
    );
    const old = useSsh.getState().refresh();
    const accepted = { ...session, id: "native-accepted", terminal: false };
    useSsh.getState().acceptSession(accepted);
    expect(useSsh.getState().sessions).toContainEqual(accepted);
    useSsh.getState().acceptSession({ ...accepted, title: "Updated" });
    expect(useSsh.getState().sessions.filter((item) => item.id === accepted.id)).toHaveLength(1);
    resolveSnapshot([]);
    await old;
    expect(useSsh.getState().sessions.find((item) => item.id === accepted.id)?.title).toBe(
      "Updated",
    );
    expect(closeSession).not.toHaveBeenCalled();
  });
  it("reconciles missed close notifications from an authoritative session snapshot", async () => {
    const connected = { ...session, id: "still-connected" };
    useSsh.setState({ sessions: [session, connected] });
    apiMock.sshSessions.mockResolvedValue([connected]);
    await useSsh.getState().refresh();
    expect(useSsh.getState().sessions).toEqual([connected]);
    expect(closeSession).toHaveBeenCalledExactlyOnceWith(session.id);
    expect(forgetMonitor).toHaveBeenCalledExactlyOnceWith(session.id);
    expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
  });

  it("does not resurrect sessions from a slower, older refresh", async () => {
    let resolveOld!: (sessions: SshSession[]) => void;
    apiMock.sshSessions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    const old = useSsh.getState().refresh();
    apiMock.sshSessions.mockResolvedValueOnce([]);
    await useSsh.getState().refresh();
    resolveOld([session]);
    await old;
    expect(useSsh.getState().sessions).toEqual([]);
    expect(closeSession).toHaveBeenCalledExactlyOnceWith(session.id);
  });

  it("updates all connection titles after renaming a host and ignores an older refresh", async () => {
    let resolveSnapshot!: (sessions: SshSession[]) => void;
    const others = { ...session, id: "other-host", hostId: "other", title: "Other" };
    useSsh.setState({ sessions: [session, { ...session, id: "second" }, others] });
    apiMock.sshSessions.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSnapshot = resolve;
        }),
    );
    const refresh = useSsh.getState().refresh();
    useSsh.getState().renameHost(session.hostId, "Temporary name");
    useSsh.getState().renameHost(session.hostId, "server");
    resolveSnapshot([{ ...session, title: "Temporary name" }]);
    await refresh;
    expect(useSsh.getState().sessions.map((item) => [item.id, item.title])).toEqual([
      [session.id, "server"],
      ["second", "server"],
      [others.id, "Other"],
    ]);
    expect(apiMock.sshConnect).not.toHaveBeenCalled();
    expect(apiMock.sshDisconnect).not.toHaveBeenCalled();
  });
  it("retains the session and tabs when disconnect fails", async () => {
    apiMock.sshDisconnect.mockRejectedValue(new Error("unavailable"));
    await useSsh.getState().disconnect(session.id);
    expect(useSsh.getState().sessions).toEqual([session]);
    expect(closeSession).not.toHaveBeenCalled();
    expect(useSsh.getState().disconnectingSessionIds).toEqual([]);
  });

  it("coalesces duplicate connections without clearing another host's pending state", async () => {
    let completeFirst!: (session: SshSession) => void;
    let completeSecond!: (session: SshSession) => void;
    apiMock.sshConnect
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            completeFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            completeSecond = resolve;
          }),
      );
    const first = useSsh.getState().connect(request);
    const duplicate = useSsh.getState().connect(request);
    const second = useSsh.getState().connect({ ...request, hostId: "host-2" });
    expect(first).toBe(duplicate);
    expect(apiMock.sshConnect).toHaveBeenCalledTimes(2);
    completeFirst(session);
    await first;
    expect(useSsh.getState().connectingHostIds).toEqual(["host-2"]);
    completeSecond({ ...session, id: "ssh-2", hostId: "host-2" });
    await second;
    expect(useSsh.getState().connectingHostIds).toEqual([]);
    expect(useSsh.getState().sessions).toHaveLength(2);
  });

  it("ignores a stale session snapshot after a successful connection", async () => {
    let resolveSnapshot!: (sessions: SshSession[]) => void;
    apiMock.sshSessions.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSnapshot = resolve;
        }),
    );
    const refresh = useSsh.getState().refresh();
    apiMock.sshConnect.mockResolvedValue({ ...session, id: "new-session" });
    await useSsh.getState().connect(request);
    resolveSnapshot([]);
    await refresh;
    expect(useSsh.getState().sessions.some((item) => item.id === "new-session")).toBe(true);
  });
});

it("records native closure once even when disconnect reply and close notification race", async () => {
  let complete!: () => void;
  apiMock.sshDisconnect.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  const first = useSsh.getState().disconnect(session.id);
  expect(useSsh.getState().disconnect(session.id)).toBe(first);
  useSsh.getState().forget(session.id, "closed");
  complete();
  await first;
  expect(useSsh.getState().history[0]!.events.map((e) => e.kind)).toEqual([
    "connected",
    "disconnecting",
    "ended",
  ]);
  await useSsh.getState().disconnect(session.id);
  expect(apiMock.sshDisconnect).toHaveBeenCalledTimes(1);
});

it("records sessions removed by a snapshot without making up a disconnect cause", async () => {
  apiMock.sshSessions.mockResolvedValue([]);
  await useSsh.getState().refresh();
  expect(useSsh.getState().history[0]).toMatchObject({
    session,
    events: [{ kind: "connected", at: 0 }, { kind: "ended" }],
  });
  expect(useSsh.getState().history[0]!.events[1]!.detail).toBeUndefined();
});

it("reports a coalesced disconnect failure to every initiating window without duplicate effects", async () => {
  let fail!: (reason: unknown) => void;
  const error = new Error("disconnect failed");
  apiMock.sshDisconnect.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        fail = reject;
      }),
  );
  const local = vi.fn(),
    remote = vi.fn();
  const first = useSsh.getState().disconnect(session.id, local);
  const joined = useSsh.getState().disconnect(session.id, remote);
  fail(error);
  await Promise.all([first, joined]);
  expect(apiMock.sshDisconnect).toHaveBeenCalledExactlyOnceWith(session.id);
  expect(local).toHaveBeenCalledExactlyOnceWith(error);
  expect(remote).toHaveBeenCalledExactlyOnceWith(error);
  expect(
    useSsh.getState().history[0]!.events.filter((event) => event.kind === "disconnectFailed"),
  ).toHaveLength(1);
  expect(useSsh.getState().sessions).toEqual([session]);
});

it("does not lose other disconnect observers when one caller's notification throws", async () => {
  apiMock.sshDisconnect.mockRejectedValueOnce(new Error("offline"));
  const notified = vi.fn();
  const first = useSsh.getState().disconnect(session.id, () => {
    throw new Error("broken observer");
  });
  const joined = useSsh.getState().disconnect(session.id, notified);
  await expect(first).rejects.toThrow("broken observer");
  await joined;
  expect(notified).toHaveBeenCalledOnce();
  expect(useSsh.getState().disconnectingSessionIds).toEqual([]);
});

it("batch disconnect deduplicates IDs, skips absent sessions and keeps failures retryable", async () => {
  useSsh.setState({
    sessions: [session, { ...session, id: "failed" }, { ...session, id: "kept" }],
  });
  apiMock.sshDisconnect.mockImplementation(async (id: string) => {
    if (id === "failed") throw new Error("busy");
  });
  const result = await useSsh
    .getState()
    .disconnectMany([session.id, "failed", session.id, "absent"]);
  expect(apiMock.sshDisconnect.mock.calls.map(([id]) => id).sort()).toEqual(
    ["failed", session.id].sort(),
  );
  expect(result).toEqual({ closed: [session.id], failed: ["failed"] });
  expect(useSsh.getState().sessions.map((s) => s.id)).toEqual(["failed", "kept"]);
  expect(useSsh.getState().disconnectingSessionIds).toEqual([]);
});

it("bounds simultaneous cleanup to four sessions and does not stop after a failure", async () => {
  useSsh.setState({
    sessions: Array.from({ length: 9 }, (_, i) => ({ ...session, id: String(i) })),
  });
  let active = 0,
    peak = 0;
  apiMock.sshDisconnect.mockImplementation(async (id: string) => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    if (id === "0") throw new Error("busy");
  });
  const result = await useSsh
    .getState()
    .disconnectMany(Array.from({ length: 9 }, (_, i) => String(i)));
  expect(peak).toBe(4);
  expect(result.failed).toEqual(["0"]);
  expect(result.closed).toHaveLength(8);
});
