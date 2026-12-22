import { useToasts } from "@/store/ui/toasts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";
import { api as ipcApi } from "@/lib/api/ipc";
import { useHosts } from "@/store/hosts/hosts";
import type { Host } from "@/lib/api/types";
import "@/i18n/i18n";

vi.mock("@/lib/api/rdp", () => ({
  rdpApi: {
    connect: vi.fn(),
    disconnect: vi.fn(),
    close: vi.fn(),
    session: vi.fn(),
    frame: vi.fn(),
    input: vi.fn(),
    trustCertificate: vi.fn(),
    profile: vi.fn(),
    probe: vi.fn(),
  },
}));
vi.mock("@/lib/events/native", () => ({ nativeEvents: { on: vi.fn() } }));
vi.mock("@/lib/api/ipc", () => ({
  api: { markHostUsed: vi.fn() },
  isTauri: () => false,
}));

const sessionId = "416573a0-0137-4c66-b569-11bb829b91c3";
const target = { host: "rdp.test", port: 3389, username: "alex" };
const state = (extra: Partial<RdpSessionSnapshot> = {}): RdpSessionSnapshot => ({
  sessionId,
  generation: 1,
  inputEpoch: 0,
  revision: 0,
  status: "connecting",
  error: null,
  certificate: null,
  ...extra,
});
const open = () => render(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);
let receive: (next: RdpSessionSnapshot) => void;

beforeEach(() => {
  useHosts.setState({ hosts: [] });
  vi.mocked(nativeEvents.on).mockImplementation((_name, callback) => {
    receive = callback as typeof receive;
    return Promise.resolve(() => undefined);
  });
  vi.mocked(rdpApi.session).mockResolvedValue(null);
  vi.mocked(ipcApi.markHostUsed).mockResolvedValue(undefined);
  vi.mocked(rdpApi.profile).mockResolvedValue({
    password: null,
    options: { domain: "", display: "window" },
  });
  vi.mocked(rdpApi.probe).mockResolvedValue(state());
  vi.mocked(rdpApi.connect).mockResolvedValue(state());
  vi.mocked(rdpApi.frame).mockResolvedValue(new Uint8Array());
  vi.mocked(rdpApi.input).mockResolvedValue(undefined);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => useHosts.setState({ hosts: [] }));

const savedRdpTarget = { hostId: "saved-rdp", ...target };
const savedRdpHost = (overrides: Partial<Host> = {}): Host =>
  ({
    id: savedRdpTarget.hostId,
    protocol: "rdp",
    host: savedRdpTarget.host,
    port: savedRdpTarget.port,
    username: savedRdpTarget.username,
    ...overrides,
  }) as Host;

describe("embedded RDP desktop", () => {
  it.each([
    [
      "Host",
      "",
      "Enter a DNS name or an IPv4 or IPv6 address without a username, brackets or port.",
    ],
    ["Port", "0", "Enter a port from 1 to 65535."],
  ])("reports invalid %s through shared notifications", async (label, value, message) => {
    const view = open();
    const before = useToasts.getState().items.map((item) => item.id);
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.submit(view.container.querySelector("form")!);
    await waitFor(() =>
      expect(useToasts.getState().items.filter((item) => !before.includes(item.id))).toHaveLength(
        1,
      ),
    );
    expect(useToasts.getState().items.find((item) => !before.includes(item.id))?.message).toBe(
      message,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it.each([
    ["desktop.EXAMPLE", "desktop.EXAMPLE:43389"],
    ["127.0.0.1", "127.0.0.1:43389"],
    ["::1", "[::1]:43389"],
    ["2001:db8:1234:5678:9abc:def0:1234:5678", "[2001:db8:1234:5678:9abc:def0:1234:5678]:43389"],
  ])(
    "shows %s in the toolbar and connection progress without rewriting the request",
    async (host, label) => {
      const endpoint = { ...target, host, port: 43389 };
      const view = render(
        <RdpDesktopPage sessionId={sessionId} target={endpoint} active visible />,
      );
      expect.soft(view.container.querySelector(".rdp-target strong")?.textContent).toBe(label);
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledOnce());
      expect(rdpApi.connect).toHaveBeenCalledWith(
        expect.objectContaining({ ...endpoint, sessionId, password: "test-password" }),
      );
      expect(view.container.querySelector(".rdp-placeholder span:last-child")?.textContent).toBe(
        label,
      );
      expect(view.container.querySelector(".rdp-target strong")?.textContent).toBe(label);
      act(() => receive(state({ status: "connected", revision: 1 })));
      expect(view.container.querySelector(".rdp-target strong")?.textContent).toBe(label);
    },
  );

  it("preserves blank endpoint fallbacks and partial drafts in the toolbar", () => {
    const view = render(
      <RdpDesktopPage
        sessionId={sessionId}
        target={{ ...target, host: "::1", port: 43389 }}
        active
        visible
      />,
    );
    const address = screen.getByLabelText("Host");
    const port = screen.getByLabelText("Port");
    for (const [host, draftPort, label] of [
      ["", "", "[::1]:43389"],
      ["desk-", "43", "desk-:43"],
      ["[::1]", "04", "[::1]:04"],
      ["2001:db8:", "0", "[2001:db8:]:0"],
      ["::1", "", "[::1]:43389"],
    ]) {
      fireEvent.change(address, { target: { value: host } });
      fireEvent.change(port, { target: { value: draftPort } });
      expect(view.container.querySelector(".rdp-target strong")?.textContent).toBe(label);
      expect(address).toHaveProperty("value", host);
      expect(port).toHaveProperty("value", draftPort);
    }
    expect(rdpApi.connect).not.toHaveBeenCalled();
    expect(rdpApi.profile).not.toHaveBeenCalled();
  });

  it("marks one successful saved connection across repeated session refreshes", async () => {
    useHosts.setState({ hosts: [savedRdpHost()] });
    const connected = state({
      generation: 2,
      revision: 1,
      status: "connected",
      target: savedRdpTarget,
    });
    vi.mocked(rdpApi.connect).mockResolvedValue(
      state({ generation: 2, status: "connecting", target: savedRdpTarget }),
    );
    render(<RdpDesktopPage sessionId={sessionId} target={savedRdpTarget} active visible />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledOnce());
    act(() => {
      receive(connected);
      receive({ ...connected, revision: 2 });
    });
    await waitFor(() => expect(ipcApi.markHostUsed).toHaveBeenCalledOnce());
    expect(ipcApi.markHostUsed).toHaveBeenCalledWith(savedRdpTarget.hostId);
  });

  it("does not mark a connected RDP session when its target no longer matches the saved host", async () => {
    useHosts.setState({ hosts: [savedRdpHost({ username: "different-user" })] });
    const connected = state({
      generation: 2,
      revision: 1,
      status: "connected",
      target: savedRdpTarget,
    });
    vi.mocked(rdpApi.connect).mockResolvedValue(
      state({ generation: 2, status: "connecting", target: savedRdpTarget }),
    );
    render(<RdpDesktopPage sessionId={sessionId} target={savedRdpTarget} active visible />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledOnce());
    act(() => receive(connected));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ipcApi.markHostUsed).not.toHaveBeenCalled();
  });

  it("admits one submission while the current native session is being checked", async () => {
    let finish!: (value: null) => void;
    const preflight = new Promise<null>((resolve) => {
      finish = resolve;
    });
    const view = render(
      <PanelViewStateScope controller={createPanelViewState()}>
        <RdpDesktopPage sessionId={sessionId} target={target} active visible />
      </PanelViewStateScope>,
    );
    await waitFor(() => expect(rdpApi.session).toHaveBeenCalled());
    vi.mocked(rdpApi.session).mockReturnValue(preflight);
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    const form = view.container.querySelector("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await act(async () => {
      finish(null);
    });
    await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledOnce());
  });

  it("abandons a pending login preflight when its view is removed", async () => {
    let finish!: (value: null) => void;
    const preflight = new Promise<null>((resolve) => {
      finish = resolve;
    });
    const view = render(
      <PanelViewStateScope controller={createPanelViewState()}>
        <RdpDesktopPage sessionId={sessionId} target={target} active visible />
      </PanelViewStateScope>,
    );
    await waitFor(() => expect(rdpApi.session).toHaveBeenCalled());
    vi.mocked(rdpApi.session).mockReturnValue(preflight);
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    fireEvent.submit(view.container.querySelector("form")!);
    view.unmount();
    await act(async () => {
      finish(null);
    });
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it("abandons preflight after hiding the view and surfaces a failed session check", async () => {
    let finish!: (value: null) => void;
    const controller = createPanelViewState();
    const contents = (visible: boolean) => (
      <PanelViewStateScope controller={controller}>
        <RdpDesktopPage sessionId={sessionId} target={target} active={visible} visible={visible} />
      </PanelViewStateScope>
    );
    const view = render(contents(true));
    await waitFor(() => expect(rdpApi.session).toHaveBeenCalled());
    vi.mocked(rdpApi.session).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    const connect = screen.getByRole("button", { name: "Connect" });
    fireEvent.click(connect);
    expect(connect).toHaveProperty("disabled", true);
    view.rerender(contents(false));
    await act(async () => {
      finish(null);
    });
    expect(rdpApi.connect).not.toHaveBeenCalled();
    view.rerender(contents(true));
    const retry = screen.getByRole("button", { name: "Connect" });
    expect(retry).toHaveProperty("disabled", false);
    vi.mocked(rdpApi.session).mockRejectedValue(new Error("Session check failed"));
    fireEvent.click(retry);
    await waitFor(() =>
      expect(
        useToasts.getState().items.some((item) => item.message === "Session check failed"),
      ).toBe(true),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rdpApi.connect).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false);
  });

  it("does not clear a newer login attempt when an abandoned preflight completes", async () => {
    let finishOld!: (value: null) => void;
    let finishCurrent!: (value: null) => void;
    let calls = 0;
    vi.mocked(rdpApi.session).mockImplementation(() => {
      calls++;
      if (calls === 1) return Promise.resolve(null);
      return new Promise((resolve) => {
        if (calls === 2) finishOld = resolve;
        else finishCurrent = resolve;
      });
    });
    const controller = createPanelViewState();
    const contents = (visible: boolean) => (
      <PanelViewStateScope controller={controller}>
        <RdpDesktopPage sessionId={sessionId} target={target} active={visible} visible={visible} />
      </PanelViewStateScope>
    );
    const view = render(contents(true));
    await waitFor(() => expect(rdpApi.session).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(finishOld).toBeTypeOf("function"));
    view.rerender(contents(false));
    view.rerender(contents(true));
    const retry = screen.getByRole("button", { name: "Connect" });
    expect(retry).toHaveProperty("disabled", false);
    fireEvent.click(retry);
    await waitFor(() => expect(finishCurrent).toBeTypeOf("function"));
    await act(async () => {
      finishOld(null);
    });
    expect(retry).toHaveProperty("disabled", true);
    fireEvent.submit(view.container.querySelector("form")!);
    expect(calls).toBe(3);
    await act(async () => {
      finishCurrent(null);
    });
    await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledOnce());
  });

  it("opens the saved endpoint login and clears the password after admission", async () => {
    open();
    expect((screen.getByLabelText("User") as HTMLInputElement).value).toBe("alex");
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "test-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(rdpApi.connect).toHaveBeenCalledWith({
        ...target,
        sessionId,
        domain: undefined,
        password: "test-password",
        width: 1280,
        height: 800,
        colorDepth: 32,
        redirectPrinters: false,
        clipboardSync: true,
        connectionSpeed: "broadband",
        bitmapCache: true,
        desktopComposition: false,
        customWidth: 1600,
        customHeight: 900,
        applicationShortcuts: true,
        cursorMode: "remote",
      }),
    );
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeTruthy();
    act(() => receive(state({ revision: 1, status: "error", error: "rdp.connectionFailed" })));
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
  });

  it("renders a connected canvas, rejects late snapshots and retains the session on unmount", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(state({ status: "connected", revision: 2 }));
    const view = open();
    expect(await screen.findByLabelText("Remote desktop")).toBeTruthy();
    await waitFor(() => expect(rdpApi.frame).toHaveBeenCalledWith(sessionId, 1, 0));
    act(() => receive(state({ status: "error", revision: 1, error: "rdp.connectionFailed" })));
    expect(screen.getByLabelText("Remote desktop")).toBeTruthy();
    view.unmount();
    expect(rdpApi.disconnect).not.toHaveBeenCalled();
    expect(rdpApi.close).not.toHaveBeenCalled();
  });

  it("reviews native certificate fingerprints and requires a new password after trust", async () => {
    const challenge = {
      host: "rdp.test",
      port: 3389,
      fingerprint: "SHA256:new",
      previousFingerprint: "SHA256:old",
    };
    vi.mocked(rdpApi.session).mockResolvedValue(
      state({
        status: "error",
        revision: 2,
        certificate: challenge,
        error: "rdp.certificateRequired",
      }),
    );
    vi.mocked(rdpApi.trustCertificate).mockResolvedValue(
      state({ status: "disconnected", revision: 3 }),
    );
    open();
    expect(await screen.findByText("Server certificate changed")).toBeTruthy();
    expect(screen.getByText("SHA256:new")).toBeTruthy();
    expect(screen.getByText("SHA256:old")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Replace trusted certificate" }));
    await waitFor(() =>
      expect(rdpApi.trustCertificate).toHaveBeenCalledWith(sessionId, 1, "SHA256:new"),
    );
    await waitFor(() => expect(screen.queryByText("Server certificate changed")).toBeNull());
    expect(rdpApi.connect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(
        useToasts
          .getState()
          .items.some((item) => item.message === "Enter a username and password."),
      ).toBe(true),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("cancels an in-flight native connection", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(state());
    vi.mocked(rdpApi.disconnect).mockResolvedValue(state({ status: "disconnected", revision: 1 }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(rdpApi.disconnect).toHaveBeenCalledWith(sessionId));
    expect(await screen.findByRole("button", { name: "Connect" })).toBeTruthy();
  });

  it("shows a failed cancellation while the connection remains pending", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(state());
    vi.mocked(rdpApi.disconnect).mockRejectedValue(new Error("IPC unavailable"));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(useToasts.getState().items.some((item) => item.message === "IPC unavailable")).toBe(
        true,
      ),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("sends the security attention sequence to the current desktop", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(state({ status: "connected", revision: 2 }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Send Ctrl+Alt+Del" }));
    await waitFor(() =>
      expect(rdpApi.input).toHaveBeenCalledWith(
        sessionId,
        1,
        {
          kind: "secureAttention",
        },
        0,
      ),
    );
  });
});
