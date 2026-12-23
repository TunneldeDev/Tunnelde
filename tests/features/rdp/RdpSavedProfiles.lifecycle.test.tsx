import { useToasts } from "@/store/ui/toasts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi } from "@/lib/api/rdp";
import type { DesktopHostProfile } from "@/lib/api/desktopHosts";
import { nativeEvents } from "@/lib/events/native";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";
import { viewIsBusy, viewStateSnapshot } from "@/lib/session/workspace/viewState";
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
    probe: vi.fn(),
    profile: vi.fn(),
  },
}));
vi.mock("@/lib/api/ipc", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@/lib/events/native", () => ({ nativeEvents: { on: vi.fn() } }));
vi.mock("@/features/rdp/RdpSurface", () => ({ RdpSurface: () => <div>Desktop pixels</div> }));

const sessionId = "416573a0-0137-4c66-b569-11bb829b91c3";
const target = { hostId: "saved", host: "rdp.test", port: 3389, username: "alex" };
const profile: DesktopHostProfile = {
  password: "vault-secret",
  options: { domain: "QA", display: "window" },
};
const profileLoads = () =>
  vi.mocked(rdpApi.profile).mock.calls.filter(([request]) => request.action === "load");
const profileSaves = () =>
  vi.mocked(rdpApi.profile).mock.calls.filter(([request]) => request.action === "saveDefaults");
let securityChanged: () => void;

function open(services?: Parameters<typeof RdpDesktopPage>[0]["services"]) {
  const controller = createPanelViewState({
    version: 1,
    fields: {
      ...(services ? { "rdp.password": "10000000-0000-4000-8000-000000000001" } : {}),
      "rdp.login": {
        host: target.host,
        port: String(target.port),
        username: target.username,
        domain: "",
      },
    },
  });
  const content = (active: boolean, visible: boolean, nextTarget = target) => (
    <PanelViewStateScope controller={controller}>
      <RdpDesktopPage {...{ sessionId, active, visible, services }} target={nextTarget} />
    </PanelViewStateScope>
  );
  const view = render(content(true, true));
  return {
    ...view,
    controller,
    resume: () => view.rerender(content(true, true)),
    hide: () => view.rerender(content(false, false)),
    retarget: (nextTarget: typeof target) => view.rerender(content(true, true, nextTarget)),
  };
}

beforeEach(() => {
  vi.mocked(nativeEvents.on).mockResolvedValue(() => {});
  vi.mocked(listen).mockImplementation((_name, callback) => {
    securityChanged = () => callback({ event: "security-changed", id: 1, payload: null });
    return Promise.resolve(() => {});
  });
  vi.mocked(rdpApi.session).mockResolvedValue(null);
  vi.mocked(rdpApi.profile).mockResolvedValue(profile);
  vi.mocked(rdpApi.probe).mockResolvedValue({
    sessionId,
    generation: 1,
    inputEpoch: 0,
    revision: 0,
    status: "disconnected",
    error: null,
    certificate: null,
    target,
  });
});

describe("saved RDP profile lifetime", () => {
  it("retries an interrupted initial read and ignores its late completion", async () => {
    let finishOld!: (value: DesktopHostProfile) => void;
    let finishNew!: (value: DesktopHostProfile) => void;
    vi.mocked(rdpApi.profile)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishOld = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishNew = resolve;
        }),
      );
    const view = open();
    expect(profileLoads()).toHaveLength(1);
    view.hide();
    view.resume();
    expect(profileLoads()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", true);
    await act(async () => finishNew({ ...profile, password: "current-secret" }));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "typed-secret" } });
    await act(async () => finishOld(profile));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "typed-secret");
    view.hide();
    view.resume();
    await act(async () => {});
    expect(profileLoads()).toHaveLength(2);
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "typed-secret");
  });

  it("discards an initial read that finishes while hidden and retries on resume", async () => {
    let finish!: (value: DesktopHostProfile) => void;
    vi.mocked(rdpApi.profile).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = open();
    view.hide();
    await act(async () => finish(profile));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "");
    expect(profileLoads()).toHaveLength(1);
    view.resume();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    expect(profileLoads()).toHaveLength(2);
  });

  it("allows manual login after a failed read and retries that read on resume", async () => {
    vi.mocked(rdpApi.profile).mockRejectedValueOnce(new Error("vault unavailable"));
    const view = open();
    await waitFor(() =>
      expect(useToasts.getState().items.some((item) => item.message === "vault unavailable")).toBe(
        true,
      ),
    );
    expect(screen.getByLabelText("Password")).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false);
    view.hide();
    view.resume();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    expect(profileLoads()).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    { label: "Host", other: "other.test", original: target.host },
    { label: "Port", other: "3390", original: String(target.port) },
    { label: "User", other: "other-user", original: target.username },
  ])("invalidates the saved identity when $label changes", async ({ label, other, original }) => {
    open();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    fireEvent.change(screen.getByLabelText(label), { target: { value: other } });
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(screen.queryByRole("switch", { name: "Remember password" })).toBeNull();
    vi.mocked(rdpApi.profile).mockResolvedValueOnce({ ...profile, password: "fresh-secret" });
    fireEvent.change(screen.getByLabelText(label), { target: { value: original } });
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "fresh-secret"),
    );
    expect(profileLoads()).toHaveLength(2);
    expect(profileSaves()).toHaveLength(0);
  });

  it("clears credentials and hydrates again when the saved host ID changes", async () => {
    const view = open();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    let finish!: (value: DesktopHostProfile) => void;
    vi.mocked(rdpApi.profile).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const replacement = { ...target, hostId: "replacement" };
    view.retarget(replacement);
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", true);
    expect(profileLoads().at(-1)?.[0]).toEqual({
      action: "load",
      target: { ...replacement, protocol: "rdp" },
    });
    await act(async () => finish({ ...profile, password: "replacement-secret" }));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "replacement-secret");
    expect(profileLoads()).toHaveLength(2);
    expect(profileSaves()).toHaveLength(0);
  });

  it("invalidates a completed profile on lock and unlock while hidden, including an empty password", async () => {
    const view = open();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "typed-secret" } });
    expect(viewIsBusy()).toBe(true);
    view.hide();
    act(() => securityChanged());
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(viewIsBusy()).toBe(false);
    expect(profileLoads()).toHaveLength(1);
    act(() => securityChanged());
    vi.mocked(rdpApi.profile).mockResolvedValueOnce({ ...profile, password: "unlocked-secret" });
    view.resume();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "unlocked-secret"),
    );
    expect(profileLoads()).toHaveLength(2);
    view.hide();
    view.resume();
    await act(async () => {});
    expect(profileLoads()).toHaveLength(2);
    view.unmount();
    expect(viewIsBusy()).toBe(false);
  });

  it("rejects a profile result from before lock and reloads after unlock without hiding", async () => {
    let finish!: (value: DesktopHostProfile) => void;
    vi.mocked(rdpApi.profile)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockRejectedValueOnce(new Error("vault locked"));
    open();
    act(() => securityChanged());
    await act(async () => finish(profile));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(profileLoads()).toHaveLength(2);
    vi.mocked(rdpApi.profile).mockResolvedValueOnce({ ...profile, password: "unlocked-secret" });
    act(() => securityChanged());
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "unlocked-secret"),
    );
    expect(profileLoads()).toHaveLength(3);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("waits for the private password transport before hydrating editable fields", async () => {
    let finish!: (value: string) => void;
    const password = {
      isStaged: () => false,
      read: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            finish = resolve;
          }),
      ),
      write: vi.fn(async () => "10000000-0000-4000-8000-000000000001"),
    };
    open({ api: rdpApi, password, retainTarget: vi.fn() });
    expect(profileLoads()).toHaveLength(0);
    expect(screen.getByLabelText("Password")).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("disabled", true);
    expect(screen.getByRole("switch", { name: "Remember password" })).toHaveProperty(
      "disabled",
      true,
    );
    await act(async () => finish("transport-secret"));
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    expect(screen.getByLabelText("Password")).toHaveProperty("disabled", false);
    expect(profileLoads()).toHaveLength(1);
  });

  it("captures a mounted view's password privately and resumes that same view's draft", async () => {
    const password = {
      isStaged: () => false,
      read: vi.fn(async () => ""),
      write: vi.fn(async () => "10000000-0000-4000-8000-000000000001"),
    };
    const view = open({ api: rdpApi, password, retainTarget: vi.fn() });
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    fireEvent.change(screen.getByLabelText("Domain (optional)"), { target: { value: "DRAFT" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "unsent-secret" } });
    view.hide();
    expect(viewIsBusy()).toBe(true);
    expect(profileSaves()).toHaveLength(0);
    expect(password.write).not.toHaveBeenCalled();
    const captured = await view.controller.captureAsync();
    expect(password.write).toHaveBeenCalledExactlyOnceWith(
      "unsent-secret",
      expect.objectContaining({
        host: target.host,
        port: String(target.port),
        username: target.username,
      }),
    );
    expect(captured.fields["rdp.login"]).toMatchObject({ domain: "DRAFT" });
    expect(captured.fields["rdp.remember"]).toBe(false);
    expect(captured.fields["rdp.password"]).toBe("10000000-0000-4000-8000-000000000001");
    expect(JSON.stringify(captured)).not.toContain("unsent-secret");
    expect(JSON.stringify(viewStateSnapshot())).not.toContain("unsent-secret");
    view.resume();
    await act(async () => {});
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "unsent-secret");
    expect(password.read).toHaveBeenCalledOnce();
    expect(profileLoads()).toHaveLength(1);
  });

  it.each([false, true])(
    "discards a settings save result when hidden, with early resume=$0",
    async (earlyResume) => {
      const view = open();
      await waitFor(() =>
        expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
      );
      let finish!: (value: DesktopHostProfile) => void;
      vi.mocked(rdpApi.profile).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Advanced RDP settings" }));
      fireEvent.click(screen.getByRole("switch", { name: "Printer redirection" }));
      expect(profileSaves()).toHaveLength(0);
      fireEvent.click(screen.getByRole("switch", { name: "Save as host defaults" }));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(profileSaves()).toHaveLength(1));
      view.hide();
      if (earlyResume) view.resume();
      await act(async () => finish(profile));
      view.resume();
      expect(view.controller.capture().fields["rdp.options"]).toMatchObject({
        redirectPrinters: false,
      });
      expect(profileSaves()[0]![0]).not.toHaveProperty("password");
      expect(rdpApi.connect).not.toHaveBeenCalled();
      expect(profileLoads()).toHaveLength(1);
    },
  );

  it.each(["identity", "security"])(
    "discards a settings save result after a changed %s",
    async (change) => {
      open();
      await waitFor(() =>
        expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
      );
      let finish!: (value: DesktopHostProfile) => void;
      vi.mocked(rdpApi.profile).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(screen.getByText("Advanced RDP settings"));
      fireEvent.click(screen.getByRole("switch", { name: "Printer redirection" }));
      fireEvent.click(screen.getByRole("switch", { name: "Save as host defaults" }));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(profileSaves()).toHaveLength(1));
      if (change === "identity") {
        fireEvent.change(screen.getByLabelText("Host"), { target: { value: "other.test" } });
        fireEvent.change(screen.getByLabelText("Host"), { target: { value: target.host } });
      } else {
        act(() => securityChanged());
      }
      await act(async () => finish(profile));
      expect(profileLoads()).toHaveLength(2);
      expect(profileSaves()).toHaveLength(1);
      expect(rdpApi.connect).not.toHaveBeenCalled();
    },
  );

  it("suppresses a retired save failure after hiding and resuming", async () => {
    const view = open();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    let fail!: (reason: unknown) => void;
    vi.mocked(rdpApi.profile).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    fireEvent.click(screen.getByRole("switch", { name: "Printer redirection" }));
    fireEvent.click(screen.getByRole("switch", { name: "Save as host defaults" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(profileSaves()).toHaveLength(1));
    view.hide();
    view.resume();
    await act(async () => fail(new Error("retired save failed")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(profileSaves()).toHaveLength(1);
  });
});
