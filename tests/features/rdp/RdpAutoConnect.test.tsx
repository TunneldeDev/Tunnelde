import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import { nativeEvents } from "@/lib/events/native";
import { useRdpAutoConnect } from "@/features/rdp/useRdpAutoConnect";
import "@/i18n/i18n";

vi.mock("@/lib/api/rdp", () => ({
  rdpApi: {
    profile: vi.fn(),
    session: vi.fn(),
    probe: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    trustCertificate: vi.fn(),
  },
}));
vi.mock("@/lib/events/native", () => ({ nativeEvents: { on: vi.fn() } }));
vi.mock("@/features/rdp/RdpSurface", () => ({ RdpSurface: () => <div>Desktop pixels</div> }));
const sessionId = "416573a0-0137-4c66-b569-11bb829b91c3";
const target = { hostId: "saved", host: "rdp.test", port: 3389, username: "alex" };
const disconnected: RdpSessionSnapshot = {
  sessionId,
  generation: 1,
  inputEpoch: 0,
  revision: 1,
  status: "disconnected",
  certificate: null,
  error: null,
  target,
};

beforeEach(() => {
  vi.mocked(nativeEvents.on).mockResolvedValue(() => {});
  vi.mocked(rdpApi.session).mockResolvedValue(null);
  vi.mocked(rdpApi.profile).mockResolvedValue({
    password: "original-secret",
    options: { domain: "QA", display: "window" },
  });
  vi.mocked(rdpApi.probe).mockResolvedValue({
    ...disconnected,
    revision: 0,
    status: "error",
    certificate: {
      host: target.host,
      port: target.port,
      fingerprint: "SHA256:observed",
      previousFingerprint: null,
    },
  });
  vi.mocked(rdpApi.connect).mockResolvedValue({
    ...disconnected,
    status: "connected",
    generation: 2,
  });
  vi.mocked(rdpApi.trustCertificate).mockResolvedValue(disconnected);
});

describe("RDP initial saved-password authorization", () => {
  it("waits for explicit Connect when the first password character is typed after trusting a certificate", async () => {
    vi.mocked(rdpApi.profile).mockResolvedValue({
      password: null,
      options: { domain: "QA", display: "window" },
    });
    render(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);
    fireEvent.click(await screen.findByRole("button", { name: "Trust certificate" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Trust certificate" })).toBeNull(),
    );
    const password = screen.getByLabelText("Password");
    fireEvent.change(password, { target: { value: "f" } });
    await act(async () => {});
    expect(rdpApi.connect).not.toHaveBeenCalled();
    fireEvent.change(password, { target: { value: "finished-password" } });
    await act(async () => {});
    expect(rdpApi.connect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(rdpApi.connect).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ password: "finished-password" }),
      ),
    );
  });

  it("retires automatic authorization when a user submits before certificate approval", async () => {
    const view = render(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);
    const trust = await screen.findByRole("button", { name: "Trust certificate" });
    fireEvent.submit(view.container.querySelector("form")!);
    fireEvent.click(trust);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Trust certificate" })).toBeNull(),
    );
    expect(rdpApi.connect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledOnce());
  });

  it.each(["password", "restore-original", "clear", "domain", "remember"])(
    "does not submit after editing %s before certificate approval",
    async (edit) => {
      render(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);
      const trust = await screen.findByRole("button", { name: "Trust certificate" });
      const password = screen.getByLabelText("Password");
      if (["password", "restore-original"].includes(edit))
        fireEvent.change(password, { target: { value: "edited" } });
      if (edit === "restore-original")
        fireEvent.change(password, { target: { value: "original-secret" } });
      if (edit === "clear") fireEvent.change(password, { target: { value: "" } });
      if (edit === "domain")
        fireEvent.change(screen.getByLabelText("Domain (optional)"), {
          target: { value: "OTHER" },
        });
      if (edit === "remember")
        fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
      fireEvent.click(trust);
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Trust certificate" })).toBeNull(),
      );
      await act(async () => {});
      expect(rdpApi.connect).not.toHaveBeenCalled();
      fireEvent.change(password, { target: { value: "complete-manual-password" } });
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await waitFor(() =>
        expect(rdpApi.connect).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ password: "complete-manual-password" }),
        ),
      );
    },
  );

  it("does not submit an edited password when certificate approval completes later", async () => {
    let approve!: (value: RdpSessionSnapshot) => void;
    vi.mocked(rdpApi.trustCertificate).mockReturnValue(
      new Promise((resolve) => {
        approve = resolve;
      }),
    );
    render(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);
    fireEvent.click(await screen.findByRole("button", { name: "Trust certificate" }));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "p" } });
    await act(async () => approve(disconnected));
    expect(rdpApi.connect).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "p");
  });
});

describe("RDP automatic credential permission", () => {
  const savedTarget = { ...target, protocol: "rdp" } as const;
  const identity = { api: rdpApi, target: savedTarget, securityVersion: 0 };
  it.each(["edited", "restored", "locked", "missing-initial", "changed-identity"])(
    "rejects %s credentials without creating a new automatic permission",
    (reason) => {
      const securityEpoch = { current: 0 };
      const f = renderHook(
        (p) => useRdpAutoConnect(p, "QA", reason === "restored", securityEpoch),
        { initialProps: identity },
      );
      if (reason === "changed-identity") f.rerender({ ...identity, target: { ...savedTarget } });
      act(() => f.result.current.acceptProfile("QA", reason !== "missing-initial"));
      if (reason === "edited") act(() => f.result.current.cancel());
      if (reason === "locked") securityEpoch.current++;
      act(() => f.result.current.acceptProfile("QA", true));
      expect(f.result.current.consume()).toBe(false);
    },
  );
  it("consumes the original complete credential permission once", () => {
    const f = renderHook(() => useRdpAutoConnect(identity, "QA", false, { current: 0 }));
    act(() => f.result.current.acceptProfile("QA", true));
    expect(f.result.current.consume()).toBe(true);
    expect(f.result.current.consume()).toBe(false);
  });
});
