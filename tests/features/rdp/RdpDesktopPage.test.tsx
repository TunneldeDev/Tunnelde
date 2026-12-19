import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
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
  },
}));
vi.mock("@/lib/events/native", () => ({ nativeEvents: { on: vi.fn() } }));

const sessionId = "416573a0-0137-4c66-b569-11bb829b91c3";
const target = { host: "rdp.test", port: 3389, username: "alex" };
const state = (extra: Partial<RdpSessionSnapshot> = {}): RdpSessionSnapshot => ({
  sessionId,
  generation: 1,
  revision: 0,
  status: "connecting",
  error: null,
  certificate: null,
  ...extra,
});
const open = () => render(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);
let receive: (next: RdpSessionSnapshot) => void;

beforeEach(() => {
  vi.mocked(nativeEvents.on).mockImplementation((_name, callback) => {
    receive = callback as typeof receive;
    return Promise.resolve(() => undefined);
  });
  vi.mocked(rdpApi.session).mockResolvedValue(null);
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

describe("embedded RDP desktop", () => {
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
    expect(await screen.findByText("Enter a username and password.")).toBeTruthy();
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
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "IPC unavailable");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("sends the security attention sequence to the current desktop", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(state({ status: "connected", revision: 2 }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Send Ctrl+Alt+Del" }));
    await waitFor(() =>
      expect(rdpApi.input).toHaveBeenCalledWith(sessionId, 1, {
        kind: "secureAttention",
      }),
    );
  });
});
