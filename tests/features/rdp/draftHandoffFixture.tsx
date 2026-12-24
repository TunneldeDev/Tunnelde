import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { RdpDesktopPage } from "@/features/rdp/RdpDesktopPage";
import { rdpApi, type RdpSessionSnapshot } from "@/lib/api/rdp";
import type { RdpDesktopServices, RdpPasswordIdentity } from "@/features/rdp/windowServices";
import type { DesktopHostProfile } from "@/lib/api/desktopHosts";
import { nativeEvents } from "@/lib/events/native";
import {
  createPanelViewState,
  PanelViewStateScope,
  type PanelViewCapsule,
} from "@/lib/panels/state/viewState";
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

export const sessionId = "416573a0-0137-4c66-b569-11bb829b91c3";
export const target = { hostId: "saved", host: "rdp.test", port: 3389, username: "alex" };
export const passwordIdentity = {
  hostId: target.hostId,
  host: target.host,
  port: String(target.port),
  username: target.username,
  domain: "DRAFT",
};
export const profile: DesktopHostProfile = {
  password: "vault-secret",
  options: { domain: "SAVED", display: "custom", customWidth: 1600, customHeight: 900 },
};
export const loads = () =>
  vi.mocked(rdpApi.profile).mock.calls.filter(([r]) => r.action === "load");
export const saves = () =>
  vi.mocked(rdpApi.profile).mock.calls.filter(([r]) => r.action === "saveDefaults");
export const securityListeners = new Set<() => void>();
let current: RdpSessionSnapshot;

export async function ready(controller: ReturnType<typeof createPanelViewState>) {
  await act(async () => {});
  await controller.waitReady(new AbortController().signal);
}

beforeEach(() => {
  securityListeners.clear();
  vi.mocked(nativeEvents.on).mockResolvedValue(() => {});
  vi.mocked(listen).mockImplementation((_name, callback) => {
    const changed = () => callback({ event: "security-changed", id: 1, payload: null });
    securityListeners.add(changed);
    return Promise.resolve(() => {
      securityListeners.delete(changed);
    });
  });
  current = {
    sessionId,
    generation: 1,
    inputEpoch: 0,
    revision: 0,
    status: "disconnected",
    error: null,
    certificate: null,
    target,
  };
  vi.mocked(rdpApi.session).mockImplementation(async () => current);
  vi.mocked(rdpApi.probe).mockImplementation(async () => current);
  vi.mocked(rdpApi.profile).mockResolvedValue(profile);
  vi.mocked(rdpApi.connect).mockImplementation(async () => {
    current = { ...current, generation: 2, status: "connected" };
    return current;
  });
  vi.mocked(rdpApi.disconnect).mockImplementation(async () => {
    current = { ...current, revision: current.revision + 1, status: "disconnected" };
    return current;
  });
});

export function fixture() {
  // Native services are mocked. Both views mount the production page with
  // separate real controllers and transport the captured capsule unchanged.
  let privateDraft: { value: string; receipt: string; identity: RdpPasswordIdentity } | null = null;
  let revision = 0;
  const password = {
    read: vi.fn(async (identity: RdpPasswordIdentity, receipt?: string): Promise<string | null> =>
      privateDraft &&
      privateDraft.receipt === receipt &&
      JSON.stringify(identity) === JSON.stringify(privateDraft.identity)
        ? privateDraft.value
        : null,
    ),
    write: vi.fn(async (value: string, identity: RdpPasswordIdentity) => {
      const receipt = `00000000-0000-4000-8000-${String(++revision).padStart(12, "0")}`;
      privateDraft = { value, receipt, identity };
      return receipt;
    }),
  };
  function mount(
    capsule?: PanelViewCapsule,
    active = true,
    binding?: {
      controller: ReturnType<typeof createPanelViewState>;
      services: RdpDesktopServices;
    },
  ) {
    const controller = binding?.controller ?? createPanelViewState(capsule);
    let staged = !active && !!capsule;
    const services = binding?.services ?? {
      api: rdpApi,
      password: { ...password, isStaged: () => staged },
      retainTarget: vi.fn(),
    };
    const content = (active: boolean, nextTarget = target) => (
      <PanelViewStateScope controller={controller}>
        <RdpDesktopPage {...{ sessionId, target: nextTarget, active, visible: active, services }} />
      </PanelViewStateScope>
    );
    const view = render(content(active));
    return {
      ...view,
      controller,
      activate: () => {
        staged = false;
        view.rerender(content(true));
      },
      hide: () => view.rerender(content(false)),
      retarget: (nextTarget: typeof target) => {
        staged = false;
        view.rerender(content(true, nextTarget));
      },
    };
  }
  async function sourceDraft(value: string, binding?: Parameters<typeof mount>[2]) {
    const source = mount(undefined, true, binding);
    await screen.findByText("Desktop pixels");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await screen.findByLabelText("Password");
    fireEvent.click(screen.getByRole("switch", { name: "Remember password" }));
    fireEvent.change(screen.getByLabelText("Domain (optional)"), { target: { value: "DRAFT" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value } });
    return source;
  }
  async function capture(source: ReturnType<typeof mount>) {
    source.hide();
    let capsule!: PanelViewCapsule;
    await act(async () => {
      capsule = await source.controller.captureAsync();
    });
    source.unmount();
    source.controller.dispose();
    return capsule;
  }
  return {
    password,
    mount,
    sourceDraft,
    capture,
    clearPrivate: () => {
      privateDraft = null;
    },
  };
}
