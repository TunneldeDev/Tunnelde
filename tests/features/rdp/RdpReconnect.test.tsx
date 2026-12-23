import { useToasts } from "@/store/ui/toasts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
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
vi.mock("@/lib/api/ipc", () => ({ api: { markHostUsed: vi.fn() }, isTauri: () => false }));

const sessionId = "416573a0-0137-4c66-b569-11bb829b91c3";
const target = { hostId: "saved-rdp", host: "rdp.test", port: 3389, username: "alex" };
const state = (extra: Partial<RdpSessionSnapshot> = {}): RdpSessionSnapshot => ({
  sessionId,
  generation: 2,
  inputEpoch: 0,
  revision: 1,
  status: "connected",
  target,
  error: null,
  certificate: null,
  ...extra,
});
const reconnect = () =>
  state({ status: "reconnecting", revision: 2, inputEpoch: 1, reconnectAttempt: 1 });
let receive: (next: RdpSessionSnapshot) => void;
const open = () => render(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);

beforeEach(() => {
  useHosts.setState({
    hosts: [
      {
        id: target.hostId,
        protocol: "rdp",
        host: target.host,
        port: target.port,
        username: target.username,
      } as Host,
    ],
  });
  vi.mocked(nativeEvents.on).mockImplementation((_name, callback) => {
    receive = callback as typeof receive;
    return Promise.resolve(() => undefined);
  });
  vi.mocked(rdpApi.session).mockResolvedValue(state());
  vi.mocked(rdpApi.profile).mockResolvedValue({
    password: null,
    options: { domain: "", display: "window" },
  });
  vi.mocked(rdpApi.frame).mockResolvedValue(new Uint8Array());
  vi.mocked(rdpApi.input).mockResolvedValue(undefined);
  vi.mocked(ipcApi.markHostUsed).mockResolvedValue(undefined);
  vi.mocked(rdpApi.disconnect).mockResolvedValue(
    state({ status: "disconnected", inputEpoch: 1, revision: 4 }),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

describe("RDP automatic recovery", () => {
  it("returns to the saved host only after a deliberate disconnect", async () => {
    const onReturnToHost = vi.fn();
    render(<RdpDesktopPage {...{ sessionId, target, onReturnToHost }} active visible />);
    await screen.findByLabelText("Remote desktop");
    act(() => receive(reconnect()));
    expect(onReturnToHost).not.toHaveBeenCalled();
    act(() => receive(state({ revision: 3, inputEpoch: 1 })));
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    await waitFor(() =>
      expect(onReturnToHost).toHaveBeenCalledExactlyOnceWith(
        state({ status: "disconnected", inputEpoch: 1, revision: 4 }),
      ),
    );
    expect(document.querySelector(".desktop-login")).toBeNull();
  });

  it("lets the user cancel a failed initial probe with no native session", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(null);
    vi.mocked(rdpApi.probe).mockRejectedValue(new Error("rdp.frameUnavailable"));
    const onReturnToHost = vi.fn();
    render(<RdpDesktopPage {...{ sessionId, target, onReturnToHost }} active visible />);
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(onReturnToHost).toHaveBeenCalledWith(expect.objectContaining({ generation: 0 })),
    );
    expect(rdpApi.disconnect).not.toHaveBeenCalled();
  });

  it("keeps Cancel terminal when a moved view has hydrated a saved password", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(reconnect());
    let hydrate!: (profile: Awaited<ReturnType<typeof rdpApi.profile>>) => void;
    vi.mocked(rdpApi.profile).mockReturnValue(new Promise((resolve) => (hydrate = resolve)));
    open();
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(rdpApi.profile).toHaveBeenCalled());
    await act(async () => {
      hydrate({ password: "vault-secret", options: { domain: "QA", display: "window" } });
    });
    fireEvent.click(cancel);
    await screen.findByRole("button", { name: "Connect" });
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    await act(async () => {});
    expect(rdpApi.connect).not.toHaveBeenCalled();
    expect(
      vi.mocked(rdpApi.profile).mock.calls.every(([request]) => request.action === "load"),
    ).toBe(true);
  });

  it("clears the old surface, resumes with the fresh epoch, and avoids repeated host/profile writes", async () => {
    open();
    const oldCanvas = await screen.findByLabelText("Remote desktop");
    await waitFor(() => expect(ipcApi.markHostUsed).toHaveBeenCalledOnce());
    fireEvent.keyDown(screen.getByLabelText("Remote desktop keyboard input"), {
      code: "ControlLeft",
      key: "Control",
      ctrlKey: true,
    });
    act(() => receive(reconnect()));
    expect(screen.queryByLabelText("Remote desktop")).toBeNull();
    expect(screen.getAllByText("Reconnecting…").length).toBeGreaterThan(0);
    expect(screen.getByText("Attempt 1 of 3")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);
    expect(screen.queryByRole("button", { name: "Send Ctrl+Alt+Del" })).toBeNull();
    act(() => receive(state({ revision: 3, inputEpoch: 1 })));
    const freshCanvas = await screen.findByLabelText("Remote desktop");
    expect(freshCanvas).not.toBe(oldCanvas);
    fireEvent.click(screen.getByRole("button", { name: "Send Ctrl+Alt+Del" }));
    await waitFor(() =>
      expect(rdpApi.input).toHaveBeenCalledWith(sessionId, 2, { kind: "secureAttention" }, 1),
    );
    await waitFor(() =>
      expect(rdpApi.input).toHaveBeenCalledWith(
        sessionId,
        2,
        expect.objectContaining({ code: "ControlLeft", pressed: false }),
        0,
      ),
    );
    expect(ipcApi.markHostUsed).toHaveBeenCalledOnce();
    expect(rdpApi.connect).not.toHaveBeenCalled();
    expect(
      vi.mocked(rdpApi.profile).mock.calls.every(([request]) => request.action === "load"),
    ).toBe(true);
  });

  it.each(["cancel", "failure", "certificate"])(
    "returns %s to the same login draft",
    async (end) => {
      vi.mocked(rdpApi.session).mockResolvedValue(state({ status: "error", revision: 0 }));
      open();
      const domain = await screen.findByLabelText("Domain (optional)");
      await waitFor(() => expect(domain).toHaveProperty("disabled", false));
      fireEvent.change(domain, { target: { value: "UNSENT" } });
      act(() => receive(state()));
      await screen.findByLabelText("Remote desktop");
      act(() => receive(reconnect()));
      if (end === "cancel") {
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(rdpApi.disconnect).toHaveBeenCalledWith(sessionId));
      } else {
        act(() =>
          receive(
            state({
              status: "error",
              revision: 4,
              inputEpoch: 1,
              error:
                end === "certificate"
                  ? "rdp.reconnectCertificateRequired"
                  : "rdp.reconnectionFailed",
            }),
          ),
        );
        await waitFor(() =>
          expect(
            useToasts
              .getState()
              .items.some((item) =>
                item.message.includes(end === "certificate" ? "certificate" : "reconnect"),
              ),
          ).toBe(true),
        );
        expect(screen.queryByRole("alert")).toBeNull();
      }
      await screen.findByRole("button", { name: "Connect" });
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "UNSENT");
      expect(screen.getByLabelText("Host")).toHaveProperty("value", target.host);
      expect(screen.getByLabelText("User")).toHaveProperty("value", target.username);
      expect(rdpApi.connect).not.toHaveBeenCalled();
      expect(rdpApi.trustCertificate).not.toHaveBeenCalled();
    },
  );

  it("does not mark host use when a fresh moved view attaches during or after recovery", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(reconnect());
    const view = open();
    await screen.findByRole("button", { name: "Cancel" });
    act(() => receive(state({ revision: 3, inputEpoch: 1 })));
    await screen.findByLabelText("Remote desktop");
    view.unmount();
    vi.mocked(rdpApi.session).mockResolvedValue(state({ revision: 3, inputEpoch: 1 }));
    open();
    await screen.findByLabelText("Remote desktop");
    expect(ipcApi.markHostUsed).not.toHaveBeenCalled();
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });
});
