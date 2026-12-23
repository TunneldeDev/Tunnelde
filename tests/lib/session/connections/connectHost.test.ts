import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiMock,
  launchConnection,
  openTerminal,
  openRemoteDesktop,
  openVncDesktop,
  openSftp,
  openMonitor,
  openProcesses,
} = vi.hoisted(() => ({
  apiMock: { sshConnect: vi.fn(), markHostUsed: vi.fn() },
  launchConnection: vi.fn(),
  openTerminal: vi.fn(),
  openRemoteDesktop: vi.fn(),
  openVncDesktop: vi.fn(),
  openSftp: vi.fn(),
  openMonitor: vi.fn(),
  openProcesses: vi.fn(),
}));
vi.mock("@/lib/api/ipc", () => ({ api: apiMock }));
vi.mock("@/lib/api/connections/clients", () => ({ launchConnection }));
vi.mock("@/store/workspace", () => ({
  useWorkspace: {
    getState: () => ({
      openTerminal,
      openRemoteDesktop,
      openVncDesktop,
      openSftp,
      openMonitor,
      openProcesses,
    }),
  },
}));
import "@/i18n/i18n";
import { connectHostDirectly } from "@/lib/session/connections/connectHost";
import type { Host } from "@/lib/api/types";
import { useDialogs } from "@/store/ui/dialogs";
import { useSsh } from "@/store/session/ssh";

const host = { id: "h1", name: "Web", authMethod: "password" } as Host;

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.markHostUsed.mockResolvedValue(undefined);
  useDialogs.setState({ dialog: { kind: "none" } });
  useSsh.setState({ sessions: [], connectingHostId: null, connectingHostIds: [] });
});

describe("direct host connection", () => {
  it("awaits each authentication fallback before starting the next selected host", async () => {
    apiMock.sshConnect.mockRejectedValue({ code: "ssh", message: "ssh.passwordRequired" });
    const second = { ...host, id: "h2" };
    const pending = (async () => {
      for (const selected of [host, second]) await connectHostDirectly(selected, "monitor");
    })();
    await vi.waitFor(() => expect(useDialogs.getState().dialog).toMatchObject({ host }));
    expect(apiMock.sshConnect).toHaveBeenCalledOnce();
    useDialogs.getState().close();
    await vi.waitFor(() => expect(useDialogs.getState().dialog).toMatchObject({ host: second }));
    useDialogs.getState().openGroup();
    await pending;
    expect(apiMock.sshConnect).toHaveBeenCalledTimes(2);
  });
  it.each(["sftp", "monitor", "processes"] as const)(
    "connects directly to %s and retains the destination after trust or authentication is required",
    async (after) => {
      const session = { id: "s1", hostId: host.id };
      apiMock.sshConnect.mockResolvedValueOnce(session);
      await connectHostDirectly(host, after);
      expect(
        { sftp: openSftp, monitor: openMonitor, processes: openProcesses }[after],
      ).toHaveBeenCalledWith(session);
      if (after === "monitor")
        expect(apiMock.sshConnect).toHaveBeenCalledWith({
          hostId: host.id,
          background: true,
          purpose: "monitor",
          cols: 120,
          rows: 32,
        });
      expect(useDialogs.getState().dialog.kind).toBe("none");
      useSsh.setState({ sessions: [] });
      apiMock.sshConnect.mockRejectedValueOnce({ code: "ssh", message: "ssh.hostKeyUntrusted" });
      const pending = connectHostDirectly(host, after);
      await vi.waitFor(() =>
        expect(useDialogs.getState().dialog).toMatchObject({ kind: "connect", host, after }),
      );
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      useDialogs.getState().close();
      await pending;
      expect(settled).toBe(true);
    },
  );
  it("uses backend credential and host-key checks and opens the terminal without a dialog", async () => {
    const session = { id: "s1", hostId: host.id };
    apiMock.sshConnect.mockResolvedValue(session);
    await connectHostDirectly(host);
    expect(apiMock.sshConnect).toHaveBeenCalledWith({ hostId: "h1", cols: 120, rows: 32 });
    expect(openTerminal).toHaveBeenCalledWith(session, { replaceHostPreview: true });
    expect(useDialogs.getState().dialog.kind).toBe("none");
  });

  it.each(["ssh.hostKeyUntrusted", "ssh.hostKeyChanged", "ssh.passwordRequired", "ssh.authFailed"])(
    "falls back to the connection dialog on %s without opening a terminal",
    async (message) => {
      apiMock.sshConnect.mockRejectedValue({ code: "ssh", message });
      const pending = connectHostDirectly(host);
      await vi.waitFor(() => expect(useDialogs.getState().dialog.kind).toBe("connect"));
      expect(useDialogs.getState().dialog).toEqual(
        expect.objectContaining({ kind: "connect", host, error: expect.any(String) }),
      );
      useDialogs.getState().close();
      await pending;
      expect(openTerminal).not.toHaveBeenCalled();
      expect(useSsh.getState().connectingHostIds).toEqual([]);
    },
  );

  it("opens saved RDP hosts in the application desktop with their username", async () => {
    await connectHostDirectly({
      ...host,
      protocol: "rdp",
      host: "rdp.test",
      port: 3389,
      username: "alex",
    });
    expect(openRemoteDesktop).toHaveBeenCalledWith({
      hostId: "h1",
      host: "rdp.test",
      port: 3389,
      username: "alex",
    });
    expect(apiMock.sshConnect).not.toHaveBeenCalled();
    expect(openTerminal).not.toHaveBeenCalled();
  });

  it("opens saved VNC hosts in an embedded desktop", async () => {
    await connectHostDirectly({ ...host, protocol: "vnc", host: "desktop.example", port: 5901 });
    expect(openVncDesktop).toHaveBeenCalledWith({
      host: "desktop.example",
      port: 5901,
      hostId: "h1",
      username: undefined,
    });
    expect(apiMock.sshConnect).not.toHaveBeenCalled();
    expect(openTerminal).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation before launching a saved Telnet host", async () => {
    await connectHostDirectly({
      ...host,
      name: "Console",
      protocol: "telnet",
      host: "console.example",
      port: 2323,
    });
    expect(launchConnection).not.toHaveBeenCalled();
    const dialog = useDialogs.getState().dialog;
    expect(dialog).toMatchObject({ kind: "confirm", title: "Telnet · Console" });
    if (dialog.kind !== "confirm") throw new Error("expected Telnet confirmation");
    await dialog.onConfirm();
    expect(launchConnection).toHaveBeenCalledWith({
      method: "telnet",
      host: "console.example",
      port: 2323,
    });
    expect(apiMock.sshConnect).not.toHaveBeenCalled();
    expect(openTerminal).not.toHaveBeenCalled();
  });

  it("passes saved serial settings to the external client", async () => {
    const serialOptions = { dataBits: 7, stopBits: "2", parity: "e", flowControl: "R" } as const;
    await connectHostDirectly({
      ...host,
      protocol: "serial",
      host: "COM7",
      port: 1,
      serialDevice: "COM7",
      baudRate: 9600,
      serialOptions,
    });
    expect(launchConnection).toHaveBeenCalledWith({
      method: "serial",
      device: "COM7",
      baud: 9600,
      options: serialOptions,
    });
    expect(apiMock.sshConnect).not.toHaveBeenCalled();
    expect(openTerminal).not.toHaveBeenCalled();
  });

  it("does not start duplicate SSH handshakes when a host is activated repeatedly", async () => {
    let resolve!: (value: unknown) => void;
    apiMock.sshConnect.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const first = connectHostDirectly(host);
    const second = connectHostDirectly(host);
    expect(apiMock.sshConnect).toHaveBeenCalledOnce();
    resolve({ id: "s1", hostId: "h1" });
    await Promise.all([first, second]);
    expect(useSsh.getState().connectingHostIds).toEqual([]);
  });

  it("reuses an existing ordinary connection for a monitor without opening another SSH session", async () => {
    const session = {
      id: "existing",
      hostId: host.id,
      purpose: "terminal",
      title: "Web",
      address: "Web",
      cols: 120,
      rows: 32,
      connectedAt: Date.now(),
    } as const;
    useSsh.setState({ sessions: [session] });
    await connectHostDirectly(host, "monitor");
    expect(openMonitor).toHaveBeenCalledExactlyOnceWith(session);
    expect(apiMock.sshConnect).not.toHaveBeenCalled();
  });
});
