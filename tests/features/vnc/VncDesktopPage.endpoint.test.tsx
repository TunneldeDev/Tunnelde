import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { VncDesktopPage } from "@/features/vnc/VncDesktopPage";
import { useSecurity, type SecurityStatus } from "@/features/security/api";
import { useWorkspace, workspaceRecords } from "@/store/workspace";
import { useHosts } from "@/store/hosts/hosts";
import { desktopHostProfile } from "@/lib/api/desktopHosts";
import type { Host } from "@/lib/api/types";

vi.mock("@/lib/api/desktopHosts", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/lib/api/desktopHosts")),
  desktopHostProfile: vi.fn(),
}));
const hostApi = vi.hoisted(() => ({ markHostUsed: vi.fn() }));
vi.mock("@/lib/api/ipc", () => ({ api: hostApi }));

const mocks = vi.hoisted(() => ({ create: vi.fn(), open: vi.fn(), close: vi.fn() }));
vi.mock("@novnc/novnc", () => ({
  default: class {
    constructor(...args: unknown[]) {
      return mocks.create(...args);
    }
  },
}));
vi.mock("@/features/vnc/VncSocket", () => ({
  VncSocket: class {
    open = mocks.open;
    close = mocks.close;
  },
}));

class Client extends EventTarget {
  disconnect = vi.fn();
  blur = vi.fn();
  sendCredentials = vi.fn();
}

// Subscribe to the real store so target publication exercises page effects too.
function Desktop() {
  const tab = useWorkspace((state) => state.tabs[0]);
  return tab?.vnc ? (
    <VncDesktopPage sessionId={tab.id.slice(4)} target={tab.vnc} active visible />
  ) : null;
}
const tab = () => useWorkspace.getState().tabs[0]!;
const connect = () => fireEvent.click(screen.getByRole("button", { name: "Connect" }));
let client: Client;
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useSecurity.setState({ status: null });
  useHosts.setState({ hosts: [] });
  hostApi.markHostUsed.mockResolvedValue(undefined);
  vi.mocked(desktopHostProfile).mockResolvedValue({
    password: "vault-secret",
    options: { domain: "", display: "window", fit: true },
  });
  useWorkspace.setState({
    tabs: [],
    panes: [{ id: "pane-1", tabIds: [], activeId: null }],
    activePaneId: "pane-1",
    activeId: null,
    split: null,
    layout: { kind: "pane", paneId: "pane-1" },
  });
  client = new Client();
  mocks.create.mockReturnValue(client);
  mocks.open.mockResolvedValue(undefined);
});

describe("VNC connected endpoint", () => {
  it("publishes the successful transport endpoint and restores it without connecting", () => {
    useWorkspace.getState().openVncDesktop({ host: "127.0.0.1", port: 5900 });
    const mounted = render(<Desktop />);
    fireEvent.change(screen.getByLabelText("Port"), { target: { value: "21783" } });
    connect();
    expect(mocks.open).toHaveBeenCalledWith({ host: "127.0.0.1", port: 21783 });
    expect(tab().title).toBe("127.0.0.1:5900");
    act(() => client.dispatchEvent(new Event("connect")));
    expect(tab().title).toBe("127.0.0.1:21783");
    expect(tab().vnc).toEqual({ host: "127.0.0.1", port: 21783 });
    expect(mocks.open).toHaveBeenCalledOnce();
    const records = workspaceRecords();
    mounted.unmount();
    useWorkspace.getState().hydrate(records);
    render(<Desktop />);
    expect(screen.getByLabelText("Port")).toHaveProperty("value", "21783");
    expect(screen.getByRole("status").textContent).toBe(i18n.t("vnc.disconnected"));
    expect(mocks.open).toHaveBeenCalledOnce();
  });

  it("formats an edited IPv6 destination and keeps other tabs and pane state intact", () => {
    useWorkspace.getState().openVncDesktop({ host: "first.example", port: 5900 });
    useWorkspace.getState().openVncDesktop({ host: "other.example", port: 5901 });
    const other = useWorkspace.getState().tabs[1];
    const panes = useWorkspace.getState().panes;
    const activeId = useWorkspace.getState().activeId;
    render(<Desktop />);
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "::1" } });
    fireEvent.change(screen.getByLabelText("Port"), { target: { value: "21783" } });
    connect();
    expect(tab().vnc).toMatchObject({ host: "first.example", port: 5900 });
    act(() => client.dispatchEvent(new Event("connect")));
    expect(tab().title).toBe("[::1]:21783");
    expect(tab().vnc).toEqual({ host: "::1", port: 21783 });
    expect(useWorkspace.getState().tabs[1]).toBe(other);
    expect(useWorkspace.getState().panes).toBe(panes);
    expect(useWorkspace.getState().activeId).toBe(activeId);
    expect(mocks.open).toHaveBeenCalledOnce();
  });

  it.each(["failure", "disconnect", "lock", "unmount", "close"])(
    "ignores success from a retired attempt after %s",
    (reason) => {
      useWorkspace.getState().openVncDesktop({ host: "127.0.0.1", port: 5900 });
      const original = tab();
      const mounted = render(<Desktop />);
      fireEvent.change(screen.getByLabelText("Port"), { target: { value: "21783" } });
      connect();
      expect(tab()).toBe(original);
      if (reason === "failure")
        act(() =>
          client.dispatchEvent(new CustomEvent("disconnect", { detail: { clean: false } })),
        );
      else if (reason === "disconnect")
        fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
      else if (reason === "lock")
        act(() =>
          useSecurity.setState({ status: { locked: true, generation: 2 } as SecurityStatus }),
        );
      else if (reason === "close") act(() => useWorkspace.getState().close(original.id));
      else mounted.unmount();
      act(() => client.dispatchEvent(new Event("connect")));
      if (reason === "close") expect(useWorkspace.getState().tabs).toEqual([]);
      else expect(tab()).toBe(original);
    },
  );

  it("keeps the last connected target during failure and ignores an older client on retry", () => {
    useWorkspace.getState().openVncDesktop({ host: "127.0.0.1", port: 5900 });
    render(<Desktop />);
    connect();
    act(() => client.dispatchEvent(new Event("connect")));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    fireEvent.change(screen.getByLabelText("Port"), { target: { value: "21783" } });
    const previous = client;
    client = new Client();
    mocks.create.mockReturnValue(client);
    connect();
    const original = tab();
    act(() => previous.dispatchEvent(new Event("connect")));
    expect(tab()).toBe(original);
    act(() => client.dispatchEvent(new CustomEvent("disconnect", { detail: { clean: false } })));
    expect(tab()).toBe(original);
    client = new Client();
    mocks.create.mockReturnValue(client);
    connect();
    act(() => client.dispatchEvent(new Event("connect")));
    expect(tab().title).toBe("127.0.0.1:21783");
    expect(mocks.open).toHaveBeenCalledTimes(3);
  });

  const saved = { host: "saved.example", port: 5900, hostId: "saved-vnc", username: "alex" };
  const savedHost = {
    id: saved.hostId,
    protocol: "vnc",
    host: saved.host,
    port: saved.port,
    username: saved.username,
  } as Host;
  const openSaved = () => {
    useHosts.setState({ hosts: [savedHost] });
    useWorkspace.getState().openVncDesktop(saved);
    return render(<Desktop />);
  };

  it("detaches an edited saved endpoint without loading credentials or reconnecting on publication", async () => {
    openSaved();
    await waitFor(() => expect(mocks.open).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    fireEvent.change(screen.getByLabelText("Port"), { target: { value: "21783" } });
    client = new Client();
    mocks.create.mockReturnValue(client);
    connect();
    expect(tab().hostId).toBe(saved.hostId);
    act(() => client.dispatchEvent(new Event("connect")));
    expect(tab().hostId).toBeNull();
    expect(tab().vnc).toEqual({ host: saved.host, port: 21783 });
    expect(mocks.open).toHaveBeenCalledTimes(2);
    expect(desktopHostProfile).toHaveBeenCalledOnce();
    expect(hostApi.markHostUsed).not.toHaveBeenCalled();
    expect(useHosts.getState().hosts[0]).toBe(savedHost);
  });

  it.each(["unchanged", "username", "realm", "unsubmitted"])(
    "retains only the submitted saved association for a %s challenge",
    async (identity) => {
      const mounted = openSaved();
      await waitFor(() => expect(mocks.open).toHaveBeenCalledOnce());
      act(() =>
        client.dispatchEvent(
          new CustomEvent("credentialsrequired", {
            detail: { types: ["username", "password", "target"] },
          }),
        ),
      );
      if (identity === "username")
        fireEvent.change(screen.getByLabelText(i18n.t("vnc.username")), {
          target: { value: "another-login" },
        });
      if (identity === "realm")
        fireEvent.change(screen.getByLabelText(i18n.t("vnc.target")), {
          target: { value: "private-realm" },
        });
      fireEvent.change(screen.getByLabelText("Password (if required)"), {
        target: { value: "challenge-secret" },
      });
      client.sendCredentials.mockImplementationOnce(() =>
        client.dispatchEvent(new Event("connect")),
      );
      if (identity === "unsubmitted") {
        fireEvent.change(screen.getByLabelText(i18n.t("vnc.username")), {
          target: { value: "unsubmitted-login" },
        });
        act(() => client.dispatchEvent(new Event("connect")));
      } else connect();
      const matches = identity === "unchanged" || identity === "unsubmitted";
      expect(tab().hostId).toBe(matches ? saved.hostId : null);
      expect(tab().vnc).toEqual(matches ? saved : { host: saved.host, port: saved.port });
      expect(mocks.open).toHaveBeenCalledOnce();
      expect(
        vi.mocked(desktopHostProfile).mock.calls.filter(([r]) => r.action === "load"),
      ).toHaveLength(1);
      expect(hostApi.markHostUsed).toHaveBeenCalledTimes(matches ? 1 : 0);
      const records = workspaceRecords();
      expect(JSON.stringify(records)).not.toMatch(
        /vault-secret|challenge-secret|private-realm|alex/,
      );
      mounted.unmount();
      useWorkspace.getState().hydrate(records);
      render(<Desktop />);
      expect(screen.getByLabelText("Host")).toHaveProperty("value", saved.host);
      expect(screen.getByLabelText("Password (if required)")).toHaveProperty("value", "");
      expect(mocks.open).toHaveBeenCalledOnce();
      expect(useHosts.getState().hosts[0]).toBe(savedHost);
    },
  );
});
