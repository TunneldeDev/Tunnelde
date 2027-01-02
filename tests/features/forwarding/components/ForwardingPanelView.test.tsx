import "@/i18n/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { ForwardingPanelView } from "@/features/forwarding/components/ForwardingPanelView";
import { HOST_MIME } from "@/components/layout/hosts/HostRow";
import type { ForwardingPanelViewProps } from "@/features/forwarding/components/ForwardingPanelView";
import type { ForwardInfo } from "@/features/forwarding/model/contract";

const denied = vi.hoisted(() => {
  const read = vi.fn(() => {
    throw new Error("main store must not be read");
  });
  return { read, store: Object.assign(read, { getState: read, subscribe: read }) };
});

vi.mock("@/store/hosts/hosts", () => ({ useHosts: denied.store }));
vi.mock("@/store/workspace/navigation", () => ({ useNavigation: denied.store }));
vi.mock("@/store/ui/dialogs", () => ({ useDialogs: denied.store }));
vi.mock("@/store/session/ssh", () => ({ useSsh: denied.store }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: denied.read }));
vi.mock("@/components/layout/panels/WorkbenchPanel", () => ({
  useWorkbenchPanel: () => null,
  PanelHeader: () => <header>Forwarding</header>,
}));

afterEach(() => {
  cleanup();
  expect(denied.read).not.toHaveBeenCalled();
  vi.clearAllMocks();
});

const hosts = [
  { id: "one", name: "Server one" },
  { id: "two", name: "Server two" },
];

function fixture(overrides: Partial<ForwardingPanelViewProps<(typeof hosts)[number]>> = {}) {
  const onOpenHost = vi.fn();
  const props = {
    hosts,
    hostsLoading: false,
    sessions: [],
    rules: [],
    error: null,
    onOpenHost,
    ...overrides,
  };
  return { props, onOpenHost };
}

function rule(id: string, active: boolean, sessionId: string | null, hostId = "one"): ForwardInfo {
  return {
    id,
    active,
    sessionId,
    hostId,
    revision: id,
    name: id,
    mode: "local",
    bindHost: "127.0.0.1",
    bindPort: 8080,
    targetHost: "localhost",
    targetPort: 80,
  };
}

it("delegates host clicks to the owner so it can open a dedicated panel", () => {
  const { props, onOpenHost } = fixture();
  render(<ForwardingPanelView {...props} />);

  fireEvent.click(screen.getByRole("button", { name: "Server one" }));

  expect(onOpenHost).toHaveBeenCalledExactlyOnceWith(hosts[0]);
  expect(screen.getByRole("button", { name: "Server two" })).toBeTruthy();
});

it("reorders hosts through the explicit owner callback", () => {
  const onMoveHost = vi.fn();
  const { props } = fixture({ onMoveHost });
  const { container } = render(<ForwardingPanelView {...props} />);
  const rows = container.querySelectorAll<HTMLElement>("[data-forwarding-host-id]");
  const dataTransfer = {
    types: [HOST_MIME],
    getData: vi.fn(() => "one"),
    setData: vi.fn(),
    dropEffect: "none",
    effectAllowed: "none",
  };

  fireEvent.dragStart(screen.getByRole("button", { name: "Server one" }), { dataTransfer });
  expect(dataTransfer.setData).toHaveBeenCalledWith(HOST_MIME, "one");
  fireEvent.dragOver(rows[1]!, { dataTransfer, clientY: 1 });
  fireEvent.drop(rows[1]!, { dataTransfer, clientY: 1 });
  expect(onMoveHost).toHaveBeenCalledWith("one", "two", "after");
});

it("counts only active rules with a live session in the supplied display frame", () => {
  const { props } = fixture({
    rules: [
      rule("live", true, "ssh"),
      rule("stale", true, "gone"),
      rule("stopped", false, "ssh"),
      rule("foreign", true, "ssh", "missing"),
    ],
    sessions: [{ id: "ssh", hostId: "one", purpose: "forwarding" }],
  });

  render(<ForwardingPanelView {...props} />);

  expect(screen.getByRole("button", { name: "Server one 1 Running" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Server two" })).toBeTruthy();
});

it("keeps loading and unavailable host states explicit", () => {
  const { props } = fixture({ hosts: [], hostsLoading: true });
  const view = render(<ForwardingPanelView {...props} />);

  expect(screen.getByRole("status")).toHaveProperty("textContent", "Loading");
  view.rerender(<ForwardingPanelView {...props} hostsLoading={false} />);
  expect(screen.getByText("No forwarding hosts")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Server/ })).toBeNull();
});

it("renders owner supplied errors as text", () => {
  const { props } = fixture({ error: "owner unavailable" });

  render(<ForwardingPanelView {...props} />);

  expect(screen.getByRole("alert")).toHaveProperty("textContent", "owner unavailable");
});
