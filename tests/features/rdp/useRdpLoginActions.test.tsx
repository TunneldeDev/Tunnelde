import { act, renderHook } from "@testing-library/react";
import { createStore } from "zustand/vanilla";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRdpLoginActions } from "@/features/rdp/useRdpLoginActions";
import { DEFAULT_RDP_OPTIONS } from "@/features/rdp/options";
import { notifyError } from "@/lib/api/errors";
import type { DesktopHostProfile } from "@/lib/api/desktopHosts";

vi.mock("@/lib/api/errors", () => ({ notifyError: vi.fn().mockResolvedValue(undefined) }));
type Props = Parameters<typeof useRdpLoginActions>[0];
const target = {
  hostId: "saved",
  protocol: "rdp",
  host: "desktop.test",
  port: 3389,
  username: "alex",
} as const;
const profile: DesktopHostProfile = {
  password: "test-secret",
  options: { domain: "", display: "window" },
};

function fixture(extra: Partial<Props> = {}) {
  const api = {
    profile: vi.fn().mockResolvedValue(profile),
    session: vi.fn().mockResolvedValue({ status: "connected" }),
    disconnect: vi.fn().mockResolvedValue({ status: "disconnected" }),
    connect: vi.fn().mockResolvedValue({ status: "connecting" }),
  } as unknown as Props["api"];
  const props: Props = {
    api,
    sessionId: "desktop",
    draft: { host: target.host, port: "3389", username: "alex", domain: "" },
    password: "",
    remember: true,
    defaults: profile.options,
    savedTarget: target,
    profileReady: true,
    profileLoaded: true,
    savedPasswordAvailable: true,
    onSavedPassword: vi.fn(),
    ready: true,
    viewActive: { current: true },
    viewSpan: { current: 0 },
    securityEpoch: { current: 0 },
    loginAttempt: createStore<AbortController | null>(() => null),
    checkSession: true,
    writePassword: vi.fn().mockResolvedValue(undefined),
    setPassword: vi.fn(),
    applySnapshot: vi.fn(),
    retainTarget: vi.fn(),
    onMissingCredentials: vi.fn(),
    onConnectionError: vi.fn(),
    ...extra,
  };
  const hook = renderHook((p: Props) => useRdpLoginActions(p), { initialProps: props });
  const connect = (reconnect = true) =>
    hook.result.current.connect("window", DEFAULT_RDP_OPTIONS, reconnect, true);
  return { ...hook, props, api: props.api, connect };
}
beforeEach(() => vi.clearAllMocks());

describe("RDP deliberate credential recovery", () => {
  it("uses the reconnect prompt only for this request, without writing a draft or a password", async () => {
    const f = fixture({ remember: false, savedTarget: null });
    await act(async () => {
      expect(
        await f.result.current.connect("window", DEFAULT_RDP_OPTIONS, true, true, "once"),
      ).toBe(true);
    });
    expect(f.props.writePassword).not.toHaveBeenCalled();
    expect(f.api.profile).not.toHaveBeenCalled();
    expect(f.api.disconnect).toHaveBeenCalledOnce();
    expect(f.api.connect).toHaveBeenCalledWith(expect.objectContaining({ password: "once" }));
  });
  it("loads a remembered password for reconnect without republishing the secret", async () => {
    const f = fixture();
    await act(async () => expect(await f.connect()).toBe(true));
    expect(f.api.connect).toHaveBeenCalledWith(
      expect.objectContaining({ password: "test-secret" }),
    );
    expect(f.props.writePassword).not.toHaveBeenCalled();
    expect(f.api.profile).toHaveBeenCalledExactlyOnceWith({ action: "load", target });
    expect(f.api.profile).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ password: expect.anything() }),
    );
    expect(vi.mocked(f.api.disconnect).mock.invocationCallOrder[0]).toBeGreaterThan(
      vi.mocked(f.api.profile).mock.invocationCallOrder[0]!,
    );
    expect(f.props.setPassword).toHaveBeenCalledWith("");
  });
  it("reuses a remembered password on Connect without a redundant profile save", async () => {
    const f = fixture();
    vi.mocked(f.api.session).mockResolvedValue(null);
    await act(async () => expect(await f.connect(false)).toBe(true));
    expect(f.api.profile).toHaveBeenCalledExactlyOnceWith({ action: "load", target });
    expect(f.api.disconnect).not.toHaveBeenCalled();
    expect(f.props.onSavedPassword).toHaveBeenCalledWith(true);
  });
  it("loads on deliberate reconnect after hydration even without a local confirmation marker", async () => {
    const f = fixture({ savedPasswordAvailable: false });
    await act(async () => expect(await f.connect()).toBe(true));
    expect(f.api.connect).toHaveBeenCalledWith(
      expect.objectContaining({ password: "test-secret" }),
    );
  });
  it("does not load credentials before profile hydration completes", async () => {
    const f = fixture({ savedPasswordAvailable: false, profileLoaded: false });
    await act(async () => expect(await f.connect()).toBe(false));
    expect(f.api.profile).not.toHaveBeenCalled();
    expect(f.api.disconnect).not.toHaveBeenCalled();
  });
  it.each([{ remember: false }, { savedTarget: null }] as Partial<Props>[])(
    "keeps the session if credentials cannot be recovered %j",
    async (extra) => {
      const f = fixture(extra);
      await act(async () => expect(await f.connect()).toBe(false));
      expect(f.api.profile).not.toHaveBeenCalled();
      expect(f.api.disconnect).not.toHaveBeenCalled();
      expect(f.props.onMissingCredentials).toHaveBeenCalledWith(true);
    },
  );
  it.each([null, ""])("keeps the session when the vault returns %j", async (password) => {
    const f = fixture();
    vi.mocked(f.api.profile).mockResolvedValue({ ...profile, password });
    await act(async () => expect(await f.connect()).toBe(false));
    expect(f.api.disconnect).not.toHaveBeenCalled();
    expect(f.props.onSavedPassword).toHaveBeenCalledWith(false);
  });
  it("rejects credentials for a different domain", async () => {
    const f = fixture({
      draft: { host: target.host, port: "3389", username: "alex", domain: "other" },
    });
    await act(async () => expect(await f.connect()).toBe(false));
    expect(f.api.disconnect).not.toHaveBeenCalled();
  });
  it("does not refill a password the user explicitly cleared", async () => {
    const f = fixture();
    act(() => f.result.current.changePassword(""));
    await act(async () => expect(await f.connect()).toBe(false));
    expect(f.api.profile).not.toHaveBeenCalled();
    expect(f.api.disconnect).not.toHaveBeenCalled();
  });
  it("retains the session when saving settings fails", async () => {
    const f = fixture();
    vi.mocked(f.api.profile)
      .mockResolvedValueOnce(profile)
      .mockRejectedValueOnce(new Error("Save failed"));
    await act(async () =>
      expect(
        await f.result.current.connect("window", DEFAULT_RDP_OPTIONS, true, true, undefined, true),
      ).toBe(false),
    );
    expect(f.api.disconnect).not.toHaveBeenCalled();
    expect(notifyError).toHaveBeenCalledWith(expect.any(Error), {
      domain: "rdp",
      operation: "saveProfile",
    });
  });
  it.each([
    "identity",
    "domain",
    "password",
    "hidden",
    "hide-show",
    "locked",
    "remember",
    "cancelled",
  ])("discards a late vault read after %s changes", async (change) => {
    const f = fixture();
    let resolve!: (value: typeof profile) => void;
    vi.mocked(f.api.profile).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    let task!: ReturnType<typeof f.connect>;
    act(() => {
      task = f.connect();
    });
    act(() => {
      if (change === "identity")
        f.rerender({ ...f.props, draft: { ...f.props.draft, username: "bob" } });
      if (change === "domain")
        f.rerender({ ...f.props, draft: { ...f.props.draft, domain: "other" } });
      if (change === "remember") f.rerender({ ...f.props, remember: false });
      if (change === "password") f.result.current.changePassword("");
      if (change === "hidden") f.props.viewActive.current = false;
      if (change === "hide-show") f.props.viewSpan.current++;
      if (change === "locked") f.props.securityEpoch.current++;
      if (change === "cancelled") f.props.loginAttempt.getState()?.abort();
    });
    await act(async () => {
      resolve(profile);
      expect(await task).toBe(false);
    });
    expect(f.api.disconnect).not.toHaveBeenCalled();
    expect(f.api.connect).not.toHaveBeenCalled();
  });
});
