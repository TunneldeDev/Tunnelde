import { useToasts } from "@/store/ui/toasts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import type { DesktopHostProfile } from "@/lib/api/desktopHosts";
import { nativeEvents } from "@/lib/events/native";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";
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
vi.mock("@/lib/events/native", () => ({ nativeEvents: { on: vi.fn() } }));
vi.mock("@/features/rdp/RdpSurface", () => ({ RdpSurface: () => <div>Desktop pixels</div> }));

const sessionId = "416573a0-0137-4c66-b569-11bb829b91c3";
const target = { hostId: "saved", host: "rdp.test", port: 3389, username: "alex" };
const profile: DesktopHostProfile = {
  password: "vault-secret",
  options: {
    domain: "QA",
    display: "custom",
    customWidth: 1600,
    customHeight: 900,
    colorDepth: 16,
    redirectPrinters: true,
    clipboardSync: false,
    connectionSpeed: "lan",
    bitmapCache: false,
    desktopComposition: true,
    applicationShortcuts: true,
    cursorMode: "remote",
  },
};
const state = (extra: Partial<RdpSessionSnapshot> = {}): RdpSessionSnapshot => ({
  sessionId,
  generation: 1,
  inputEpoch: 0,
  revision: 0,
  status: "disconnected",
  error: null,
  certificate: null,
  target,
  ...extra,
});
let receive: (value: RdpSessionSnapshot) => void;
const open = () => render(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);

beforeEach(() => {
  vi.mocked(nativeEvents.on).mockImplementation((_name, callback) => {
    receive = callback as typeof receive;
    return Promise.resolve(() => {});
  });
  vi.mocked(rdpApi.session).mockResolvedValue(null);
  vi.mocked(rdpApi.profile).mockResolvedValue(profile);
  vi.mocked(rdpApi.probe).mockResolvedValue(state());
  vi.mocked(rdpApi.connect).mockResolvedValue(state({ generation: 2, status: "connected" }));
  vi.mocked(rdpApi.disconnect).mockResolvedValue(state({ revision: 1 }));
  vi.mocked(rdpApi.trustCertificate).mockResolvedValue(state({ revision: 1 }));
});

describe("saved RDP connection workflow", () => {
  it("waits for explicit Connect when the first password character is typed after trusting a certificate", async () => {
    vi.mocked(rdpApi.profile).mockResolvedValue({ ...profile, password: null });
    vi.mocked(rdpApi.probe).mockResolvedValue(
      state({
        status: "error",
        certificate: {
          host: target.host,
          port: target.port,
          fingerprint: "SHA256:observed",
          previousFingerprint: null,
        },
      }),
    );
    open();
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

  it("shows the shared saved-password field after disconnect and loads only on deliberate reconnect", async () => {
    vi.mocked(rdpApi.disconnect).mockResolvedValue(state({ generation: 2, revision: 2 }));
    open();
    await screen.findByText("Desktop pixels");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const password = await screen.findByLabelText("Password");
    expect(password).toHaveProperty("value", "");
    expect(password).toHaveProperty("placeholder", "••••••••");
    expect(vi.mocked(rdpApi.profile).mock.calls.filter(([r]) => r.action === "load")).toHaveLength(
      1,
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledTimes(2));
    expect(rdpApi.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ password: "vault-secret", domain: "QA" }),
    );
    expect(vi.mocked(rdpApi.profile).mock.calls.filter(([r]) => r.action === "load")).toHaveLength(
      2,
    );
    expect(vi.mocked(rdpApi.profile).mock.calls.filter(([r]) => r.action === "save")).toHaveLength(
      0,
    );
  });

  it.each(["clear", "domain", "remember", "host"])(
    "invalidates the saved-password hint after %s is edited",
    async (change) => {
      vi.mocked(rdpApi.disconnect).mockResolvedValue(state({ generation: 2, revision: 2 }));
      open();
      await screen.findByText("Desktop pixels");
      fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
      const password = await screen.findByLabelText("Password");
      expect(password).toHaveProperty("placeholder", "••••••••");
      if (change === "clear") {
        fireEvent.change(password, { target: { value: "typed" } });
        fireEvent.change(password, { target: { value: "" } });
      }
      if (change === "domain") {
        fireEvent.change(screen.getByLabelText("Domain (optional)"), {
          target: { value: "OTHER" },
        });
        fireEvent.change(screen.getByLabelText("Domain (optional)"), { target: { value: "QA" } });
      }
      if (change === "remember")
        fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
      if (change === "host")
        fireEvent.change(screen.getByLabelText("Host"), { target: { value: "other.test" } });
      expect(password).toHaveProperty("placeholder", "");
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await act(async () => {});
      expect(rdpApi.connect).toHaveBeenCalledOnce();
      expect(
        vi.mocked(rdpApi.profile).mock.calls.filter(([r]) => r.action === "load"),
      ).toHaveLength(1);
    },
  );

  it("removes the hint after a deliberate read misses and does not refill an empty password", async () => {
    vi.mocked(rdpApi.disconnect).mockResolvedValue(state({ generation: 2, revision: 2 }));
    open();
    await screen.findByText("Desktop pixels");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const password = await screen.findByLabelText("Password");
    vi.mocked(rdpApi.profile).mockResolvedValue({ ...profile, password: null });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(password).toHaveProperty("placeholder", ""));
    expect(password).toHaveProperty("value", "");
    expect(rdpApi.connect).toHaveBeenCalledOnce();
  });

  it("keeps the desktop on a vault miss and accepts a one-time password in the same dialog", async () => {
    open();
    await screen.findByText("Desktop pixels");
    vi.mocked(rdpApi.profile).mockResolvedValue({ ...profile, password: null });
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    fireEvent.click(screen.getByRole("switch", { name: "Clipboard synchronization" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const reconnect = screen.getByRole("button", { name: "Save and reconnect now" });
    expect(screen.queryByLabelText("Password")).toBeNull();
    fireEvent.click(reconnect);
    const password = await screen.findByLabelText("Password");
    expect(rdpApi.disconnect).not.toHaveBeenCalled();
    expect(screen.getByText("Desktop pixels")).toBeTruthy();
    expect(reconnect).toHaveProperty("disabled", true);
    fireEvent.change(password, { target: { value: "one-time" } });
    fireEvent.click(reconnect);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(rdpApi.disconnect).toHaveBeenCalledOnce();
    expect(rdpApi.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ password: "one-time", clipboardSync: true }),
    );
    expect(vi.mocked(rdpApi.profile).mock.calls.at(-1)?.[0]).not.toHaveProperty("password");
  });

  it("keeps the loaded profile password but clears it when the user edits the domain", async () => {
    vi.mocked(rdpApi.session).mockResolvedValue(
      state({ status: "error", error: "rdp.connectionFailed" }),
    );
    open();
    await waitFor(() =>
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
    );
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret");
    fireEvent.change(screen.getByLabelText("Domain (optional)"), {
      target: { value: "OTHER" },
    });
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(
        useToasts
          .getState()
          .items.some((item) => item.message === "Enter a username and password."),
      ).toBe(true),
    );
    expect(rdpApi.connect).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("preserves a fresh saved tab's disconnected login draft across tab activation", async () => {
    vi.mocked(rdpApi.disconnect).mockResolvedValue(state({ generation: 2, revision: 2 }));
    const view = open();
    await screen.findByText("Desktop pixels");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const domain = await screen.findByLabelText("Domain (optional)");
    fireEvent.change(domain, { target: { value: "UNSENT-DOMAIN" } });
    view.rerender(
      <RdpDesktopPage sessionId={sessionId} target={target} active={false} visible={false} />,
    );
    view.rerender(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);
    await act(async () => {});
    expect(screen.getByLabelText("Domain (optional)")).toBe(domain);
    expect(domain).toHaveProperty("value", "UNSENT-DOMAIN");
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(
      vi.mocked(rdpApi.profile).mock.calls.filter(([request]) => request.action === "load"),
    ).toHaveLength(1);
    expect(rdpApi.connect).toHaveBeenCalledOnce();
  });

  it.each([
    { active: false, visible: true },
    { active: true, visible: false },
    { active: false, visible: false },
  ])("preserves the mounted login draft after resuming from $active/$visible", async (hidden) => {
    vi.mocked(rdpApi.session).mockResolvedValue(
      state({ status: "error", error: "rdp.connectionFailed" }),
    );
    const controller = createPanelViewState();
    const content = (active: boolean, visible: boolean) => (
      <PanelViewStateScope controller={controller}>
        <RdpDesktopPage {...{ sessionId, active, visible }} target={{ ...target }} />
      </PanelViewStateScope>
    );
    const view = render(content(true, true));
    await waitFor(() =>
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
    );
    const password = screen.getByLabelText("Password");
    fireEvent.change(screen.getByLabelText("Domain (optional)"), { target: { value: "DRAFT" } });
    fireEvent.change(password, { target: { value: "unsent-password" } });
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));

    view.rerender(content(hidden.active, hidden.visible));
    view.rerender(content(true, true));
    await act(async () => {});

    expect(screen.getByLabelText("Password")).toBe(password);
    expect({
      password: (password as HTMLInputElement).value,
      domain: (screen.getByLabelText("Domain (optional)") as HTMLInputElement).value,
      remember: screen
        .getByRole("switch", { name: "Remember password" })
        .getAttribute("aria-checked"),
      profileReads: vi.mocked(rdpApi.profile).mock.calls.length,
    }).toEqual({
      password: "unsent-password",
      domain: "DRAFT",
      remember: "false",
      profileReads: 1,
    });
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it.each([
    { active: false, visible: true },
    { active: true, visible: false },
    { active: false, visible: false },
  ])("waits for an active native owner before loading from $active/$visible", async (hidden) => {
    const view = render(<RdpDesktopPage sessionId={sessionId} target={target} {...hidden} />);
    expect(rdpApi.profile).not.toHaveBeenCalled();

    view.rerender(<RdpDesktopPage sessionId={sessionId} target={target} active visible />);
    await waitFor(() =>
      expect(rdpApi.profile).toHaveBeenCalledExactlyOnceWith({
        action: "load",
        target: { ...target, protocol: "rdp" },
      }),
    );
  });

  it("keeps remembered advanced controls locked until the saved profile is loaded", async () => {
    let finish!: (value: DesktopHostProfile) => void;
    vi.mocked(rdpApi.profile).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    open();
    await waitFor(() => expect(rdpApi.profile).toHaveBeenCalledOnce());
    for (const label of ["Password", "Domain (optional)"]) {
      expect(screen.getByLabelText(label)).toHaveProperty("disabled", true);
    }
    expect(screen.getByRole("switch", { name: "Remember password" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByLabelText("Host")).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "Advanced RDP settings" })).toHaveProperty(
      "disabled",
      true,
    );

    await act(async () => finish({ ...profile, password: null }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Advanced RDP settings" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    for (const label of ["Password", "Domain (optional)"]) {
      expect(screen.getByLabelText(label)).toHaveProperty("disabled", false);
    }
    expect(screen.getByRole("switch", { name: "Remember password" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it("probes without credentials, loads the vault and connects once with remembered options", async () => {
    open();
    await screen.findByText("Desktop pixels");
    expect(rdpApi.probe).toHaveBeenCalledExactlyOnceWith(sessionId, target);
    expect(rdpApi.connect).toHaveBeenCalledExactlyOnceWith({
      ...target,
      sessionId,
      password: "vault-secret",
      domain: "QA",
      width: 1600,
      height: 900,
      colorDepth: 16,
      redirectPrinters: true,
      clipboardSync: false,
      connectionSpeed: "lan",
      bitmapCache: false,
      desktopComposition: true,
      customWidth: 1600,
      customHeight: 900,
      applicationShortcuts: true,
      cursorMode: "remote",
    });
    expect(
      vi.mocked(rdpApi.profile).mock.calls.filter(([request]) => request.action === "save"),
    ).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Resolution" }));
    fireEvent.click(screen.getByRole("option", { name: "Follow window" }));
    await waitFor(() =>
      expect(rdpApi.profile).toHaveBeenLastCalledWith({
        action: "save",
        target: { ...target, protocol: "rdp" },
        options: expect.objectContaining({ domain: "QA", display: "window", customWidth: 1600 }),
      }),
    );
    act(() => receive(state({ generation: 2, revision: 2, status: "connected" })));
    expect(rdpApi.connect).toHaveBeenCalledOnce();
  });

  it("shows a certificate before login and continues once after approval without reentering a password", async () => {
    vi.mocked(rdpApi.probe).mockResolvedValue(
      state({
        status: "error",
        certificate: {
          host: target.host,
          port: target.port,
          fingerprint: "SHA256:observed",
          previousFingerprint: null,
        },
      }),
    );
    open();
    const trust = await screen.findByRole("button", { name: "Trust certificate" });
    expect(rdpApi.connect).not.toHaveBeenCalled();
    fireEvent.click(trust);
    await screen.findByText("Desktop pixels");
    expect(rdpApi.trustCertificate).toHaveBeenCalledExactlyOnceWith(
      sessionId,
      1,
      "SHA256:observed",
    );
    expect(rdpApi.connect).toHaveBeenCalledOnce();
    expect(vi.mocked(rdpApi.connect).mock.calls[0]![0].password).toBe("vault-secret");
  });

  it("does not reconnect when approval finishes after the tab is hidden", async () => {
    vi.mocked(rdpApi.probe).mockResolvedValue(
      state({
        status: "error",
        certificate: {
          host: target.host,
          port: target.port,
          fingerprint: "SHA256:observed",
          previousFingerprint: null,
        },
      }),
    );
    let finish!: (value: RdpSessionSnapshot) => void;
    vi.mocked(rdpApi.trustCertificate).mockReturnValue(
      new Promise((r) => {
        finish = r;
      }),
    );
    const view = open();
    fireEvent.click(await screen.findByRole("button", { name: "Trust certificate" }));
    view.rerender(
      <RdpDesktopPage sessionId={sessionId} target={target} active={false} visible={false} />,
    );
    await act(async () => finish(state({ revision: 1 })));
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it("discards a late vault read when the endpoint changes and leaves manual login usable", async () => {
    let finish!: (value: DesktopHostProfile) => void;
    vi.mocked(rdpApi.profile).mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    );
    open();
    await waitFor(() => expect(rdpApi.profile).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "other.test" } });
    await act(async () => finish(profile));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false);
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it("loads the saved profile when a panel carries a restored login draft", async () => {
    vi.mocked(rdpApi.profile).mockResolvedValueOnce({ ...profile, password: null });
    const controller = createPanelViewState({
      version: 1,
      fields: {
        "rdp.login": {
          host: target.host,
          port: String(target.port),
          username: target.username,
          domain: "",
        },
        "rdp.remember": true,
      },
    });
    render(
      <PanelViewStateScope controller={controller}>
        <RdpDesktopPage sessionId={sessionId} target={target} active visible />
      </PanelViewStateScope>,
    );

    await waitFor(() =>
      expect(rdpApi.profile).toHaveBeenCalledWith({
        action: "load",
        target: { ...target, protocol: "rdp" },
      }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
    );
    expect(
      screen.getByRole("switch", { name: "Remember password" }).getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("saves custom dimensions explicitly and connects with them without remembering passwords", async () => {
    const controller = createPanelViewState({
      version: 1,
      fields: {
        "rdp.login": {
          host: target.host,
          port: String(target.port),
          username: target.username,
          domain: "",
        },
      },
    });
    render(
      <PanelViewStateScope controller={controller}>
        <RdpDesktopPage sessionId={sessionId} target={target} active visible />
      </PanelViewStateScope>,
    );
    await waitFor(() =>
      expect(rdpApi.profile).toHaveBeenCalledWith(expect.objectContaining({ action: "load" })),
    );

    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    const width = screen.getByLabelText("Custom width");
    fireEvent.change(width, { target: { value: "1" } });
    expect(
      vi.mocked(rdpApi.profile).mock.calls.filter(([request]) => request.action === "save"),
    ).toHaveLength(0);
    fireEvent.change(width, { target: { value: "1920" } });
    fireEvent.blur(width);
    const height = screen.getByLabelText("Custom height");
    fireEvent.change(height, { target: { value: "1080" } });
    fireEvent.blur(height);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() =>
      expect(rdpApi.profile).toHaveBeenLastCalledWith({
        action: "save",
        target: { ...target, protocol: "rdp" },
        options: expect.objectContaining({
          domain: "QA",
          display: "custom",
          customWidth: 1920,
          customHeight: 1080,
        }),
      }),
    );
    expect(vi.mocked(rdpApi.profile).mock.calls.at(-1)?.[0]).not.toHaveProperty("password");
    await waitFor(() =>
      expect(rdpApi.connect).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          width: 1920,
          height: 1080,
          customWidth: 1920,
          customHeight: 1080,
        }),
      ),
    );
  });

  it("shows a translated error when advanced settings cannot be saved", async () => {
    vi.mocked(rdpApi.profile)
      .mockResolvedValueOnce(profile)
      .mockRejectedValueOnce(new Error("profile storage unavailable"));
    const controller = createPanelViewState({
      version: 1,
      fields: {
        "rdp.login": {
          host: target.host,
          port: String(target.port),
          username: target.username,
          domain: "",
        },
      },
    });
    render(
      <PanelViewStateScope controller={controller}>
        <RdpDesktopPage sessionId={sessionId} target={target} active visible />
      </PanelViewStateScope>,
    );
    await waitFor(() =>
      expect(rdpApi.profile).toHaveBeenCalledWith(expect.objectContaining({ action: "load" })),
    );
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    const width = screen.getByLabelText("Custom width");
    fireEvent.change(width, { target: { value: "1920" } });
    fireEvent.blur(width);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        useToasts.getState().items.some((item) => item.message === "profile storage unavailable"),
      ).toBe(true),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByLabelText("Custom width")).toHaveProperty("value", "1920");
  });

  it.each([
    { customWidth: 1921, customHeight: 1117, width: 1600, height: 1117 },
    { customWidth: 1920, customHeight: 0, width: 1920, height: 900 },
    { customWidth: 7680, customHeight: 4320, width: 7680, height: 900 },
  ])(
    "restores old dimensions $customWidth × $customHeight before saving or connecting",
    async ({ customWidth, customHeight, width, height }) => {
      vi.mocked(rdpApi.profile).mockResolvedValueOnce({
        ...profile,
        options: { ...profile.options, customWidth, customHeight },
      });
      open();
      await screen.findByText("Desktop pixels");
      expect(rdpApi.connect).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ width, height, customWidth: width, customHeight: height }),
      );
      expect(
        vi.mocked(rdpApi.profile).mock.calls.filter(([request]) => request.action === "save"),
      ).toHaveLength(0);
    },
  );
});
