import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import type { DesktopHostProfile } from "@/lib/api/desktopHosts";
import { nativeEvents } from "@/lib/events/native";
import { useToasts } from "@/store/ui/toasts";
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
const savedTarget = { ...target, protocol: "rdp" };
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
let stored: DesktopHostProfile;

function open(restored = false, services?: Parameters<typeof RdpDesktopPage>[0]["services"]) {
  const controller = createPanelViewState({
    version: 1,
    fields: restored
      ? {
          "rdp.login": {
            host: target.host,
            port: String(target.port),
            username: target.username,
            domain: "",
          },
        }
      : {},
  });
  return render(
    <PanelViewStateScope controller={controller}>
      <RdpDesktopPage sessionId={sessionId} target={target} active visible services={services} />
    </PanelViewStateScope>,
  );
}

beforeEach(() => {
  useToasts.setState({ items: [] });
  stored = { password: "old-vault-secret", options: { domain: "QA", display: "custom" } };
  vi.mocked(nativeEvents.on).mockResolvedValue(() => {});
  vi.mocked(rdpApi.session).mockResolvedValue(null);
  vi.mocked(rdpApi.probe).mockResolvedValue(state());
  let generation = 1;
  vi.mocked(rdpApi.connect).mockImplementation(async (request) =>
    state({
      generation: ++generation,
      status: "connected",
      target: { host: request.host, port: request.port, username: request.username },
    }),
  );
  vi.mocked(rdpApi.disconnect).mockImplementation(async () => state({ generation, revision: 1 }));
  vi.mocked(rdpApi.profile).mockImplementation(async (request) => {
    if (request.action === "saveCredential") stored = { ...stored, password: request.password };
    if (request.action === "forgetCredential") stored = { ...stored, password: null };
    return { ...stored };
  });
});

describe("RDP Remember password submission", () => {
  it.each([false, true])(
    "forgets on Connect and opens a fresh login without the old secret (restored %s)",
    async (restored) => {
      const view = open(restored);
      if (!restored) {
        await screen.findByText("Desktop pixels");
        fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
      }
      await waitFor(() =>
        expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
      );
      vi.mocked(rdpApi.profile).mockClear();
      vi.mocked(rdpApi.connect).mockClear();
      fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
      fireEvent.change(screen.getByLabelText("Password"), {
        target: { value: "one-login-secret" },
      });
      fireEvent.click(screen.getByText("Advanced RDP settings"));
      fireEvent.change(screen.getByLabelText("Custom width"), { target: { value: "1920" } });
      fireEvent.blur(screen.getByLabelText("Custom width"));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(rdpApi.profile).not.toHaveBeenCalled();
      expect(stored.password).toBe("old-vault-secret");
      expect(stored.options.domain).toBe("QA");
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await screen.findByText("Desktop pixels");
      expect(rdpApi.profile).toHaveBeenLastCalledWith({
        action: "forgetCredential",
        target: savedTarget,
        domain: "QA",
      });
      expect(rdpApi.connect).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          ...target,
          password: "one-login-secret",
          domain: "QA",
          customWidth: 1920,
        }),
      );
      view.unmount();
      vi.mocked(rdpApi.connect).mockClear();
      open();
      await waitFor(() =>
        expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
      );
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
      expect(
        screen.getByRole("switch", { name: "Remember password" }).getAttribute("aria-checked"),
      ).toBe("false");
      fireEvent.click(screen.getByText("Advanced RDP settings"));
      expect(screen.getByLabelText("Custom width")).toHaveProperty("value", "1600");
      expect(rdpApi.connect).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "keeps another domain temporary even when opting out first (%s)",
    async (optOut) => {
      open(true);
      await waitFor(() =>
        expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
      );
      if (optOut) fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
      fireEvent.change(screen.getByLabelText("Domain (optional)"), { target: { value: "TEMP" } });
      expect(screen.queryByRole("switch", { name: "Remember password" })).toBeNull();
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "temporary" } });
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await screen.findByText("Desktop pixels");
      expect(rdpApi.profile).toHaveBeenCalledExactlyOnceWith({
        action: "load",
        target: savedTarget,
      });
      expect(stored.password).toBe("old-vault-secret");
    },
  );

  it("does not save a password when Remember is turned on without Connect", async () => {
    stored.password = null;
    open(true);
    await waitFor(() =>
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
    );
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "unsent-secret" } });
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    await act(async () => {});
    expect(rdpApi.profile).toHaveBeenCalledExactlyOnceWith({ action: "load", target: savedTarget });
    expect(stored.password).toBeNull();
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it("uses the initial password once, then clears the saved hint even if Remember is enabled again", async () => {
    open(true);
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "old-vault-secret"),
    );
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    expect(stored.password).toBe("old-vault-secret");
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await screen.findByText("Desktop pixels");
    expect(rdpApi.connect).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ password: "old-vault-secret" }),
    );
    expect(stored.password).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const password = await screen.findByLabelText("Password");
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    expect(password).toHaveProperty("value", "");
    expect(password).toHaveProperty("placeholder", "");
  });

  it("does not forget the saved host when submitting a different endpoint", async () => {
    open(true);
    await waitFor(() =>
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
    );
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    fireEvent.change(screen.getByLabelText("Host"), { target: { value: "other.test" } });
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "one-login-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await screen.findByText("Desktop pixels");
    expect(rdpApi.profile).toHaveBeenCalledExactlyOnceWith({ action: "load", target: savedTarget });
    expect(stored.password).toBe("old-vault-secret");
    expect(vi.mocked(rdpApi.connect).mock.calls[0]![0]).not.toHaveProperty("hostId");
  });

  it("blocks login when the checked forget fails", async () => {
    open(true);
    await waitFor(() =>
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "QA"),
    );
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "one-login-secret" } });
    vi.mocked(rdpApi.profile).mockRejectedValueOnce(new Error("profile storage unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(
        useToasts.getState().items.some((item) => item.message === "profile storage unavailable"),
      ).toBe(true),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rdpApi.connect).not.toHaveBeenCalled();
    expect(stored.password).toBe("old-vault-secret");
  });

  it("keeps the current login password in the private memory transport after forgetting", async () => {
    let privateDraft: string | null = null;
    const password = {
      isStaged: () => false,
      read: vi.fn(async () => privateDraft),
      write: vi.fn(async (value: string) => {
        privateDraft = value;
        return "10000000-0000-4000-8000-000000000001";
      }),
    };
    open(false, { api: rdpApi, password, retainTarget: vi.fn() });
    await screen.findByText("Desktop pixels");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await screen.findByLabelText("Password");
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "one-login-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await screen.findByText("Desktop pixels");
    expect(stored.password).toBeNull();
    expect(privateDraft).toBe("one-login-secret");
    expect(password.write).toHaveBeenLastCalledWith(
      "one-login-secret",
      expect.objectContaining({
        hostId: target.hostId,
        host: target.host,
        username: target.username,
        domain: "QA",
      }),
    );
    expect(rdpApi.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ password: "one-login-secret" }),
    );
  });
});
