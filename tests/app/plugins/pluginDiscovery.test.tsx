import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { plugin } from "../../fixtures/plugins";

const mock = vi.hoisted(() => ({
  list: vi.fn(),
  start: vi.fn(),
  events: {
    onSettingsChanged: vi.fn(async () => vi.fn()),
    onUpdateState: vi.fn(async () => vi.fn()),
    onNavigate: vi.fn(async () => vi.fn()),
    onPluginState: vi.fn(async () => vi.fn()),
    onPluginSecurity: vi.fn(async () => vi.fn()),
    onTransfer: vi.fn(async () => vi.fn()),
    onSshClosed: vi.fn(async () => vi.fn()),
  },
}));
vi.mock("@/lib/api/ipc", () => ({
  isTauri: () => true,
  events: mock.events,
  api: {
    mainWindowSnapshot: async () => null,
    pluginsList: mock.list,
    pluginStart: mock.start,
    pluginActivationPlan: async (id: string) => ({ root: id, packages: [] }),
    pluginPrepareStart: async () => null,
    tabs: async () => [
      {
        id: "sidebar:plugin:formatter:chat",
        kind: "sidebar",
        title: "AI assistant",
        hostId: null,
        pinned: false,
        sortOrder: 0,
        state: null,
      },
    ],
    saveTabs: vi.fn(async () => undefined),
  },
}));
vi.mock("@/app/plugins/pluginWorkspaceBridge", () => ({
  wirePluginWorkspaceBridge: async () => vi.fn(),
  reconcilePluginWorkspace: async () => {},
}));
vi.mock("@/store/preferences/settings", () => ({
  useSettings: Object.assign(
    (
      selector: (state: {
        settings: { restoreWorkspace: boolean; keyboardShortcuts: object };
      }) => unknown,
    ) => selector({ settings: { restoreWorkspace: true, keyboardShortcuts: {} } }),
    { getState: () => ({ load: async () => undefined, settings: { restoreWorkspace: true } }) },
  ),
}));
vi.mock("@/store/plugins/pluginSecurity", () => {
  const state = {
    state: { restricted: false },
    busy: false,
    ready: true,
    loading: false,
    error: null,
    failure: null,
    recoveryDismissed: false,
    setRestricted: vi.fn(),
    load: async () => undefined,
  };
  const usePluginSecurity = Object.assign(() => state, { getState: () => state });
  return {
    reportPluginExecutionFailure: vi.fn(),
    ensurePluginPermission: async () => true,
    usePluginSecurity,
  };
});
vi.mock("@/store/hosts/hosts", () => ({
  useHosts: { getState: () => ({ load: async () => true, hosts: [] }) },
}));
vi.mock("@/store/session/ssh", () => ({
  useSsh: { getState: () => ({ refresh: async () => undefined }) },
}));
vi.mock("@/store/updates", () => ({
  useUpdates: { getState: () => ({ refresh: async () => undefined }) },
}));
vi.mock("@/store/ui/toasts", () => ({ toast: vi.fn() }));

import { bootstrap } from "@/app/bootstrap";
import { ActivityBar } from "@/components/layout/sidebar/ActivityBar";
import { PluginSidebarPanel } from "@/features/plugins/components/PluginSidebarPanel";
import { usePlugins } from "@/store/plugins";
import { useWorkspace } from "@/store/workspace";

afterEach(() => vi.useRealTimers());

it("discovers restored plugin sidebars and their activity icons through application startup alone", async () => {
  vi.useFakeTimers();
  vi.mocked(window.matchMedia).mockReturnValue({
    addEventListener: vi.fn(),
  } as unknown as MediaQueryList);
  await i18n.changeLanguage("en-US");
  usePlugins.setState({ items: [] });
  mock.start.mockResolvedValue({
    ...plugin,
    status: "running",
    runtimeId: "boot:1",
    views: [{ id: "chat", title: "AI assistant", location: "sidebar", kind: "chat", icon: "bot" }],
  });
  mock.list.mockResolvedValue([
    {
      ...plugin,
      status: "stopped",
      views: [
        { id: "chat", title: "AI assistant", location: "sidebar", kind: "chat", icon: "bot" },
      ],
    },
  ]);
  render(
    <>
      <ActivityBar />
      <PluginSidebarPanel view="plugin:formatter:chat" />
    </>,
  );
  expect(screen.queryByRole("button", { name: "AI assistant" })).toBeNull();

  await act(async () => bootstrap());

  await vi.waitFor(() => expect(screen.getByRole("button", { name: "AI assistant" })).toBeTruthy());
  await vi.waitFor(() => expect(mock.start).toHaveBeenCalledOnce());
  expect(screen.queryByText(i18n.t("pluginChat.missingView"))).toBeNull();
  expect(useWorkspace.getState().tabs.map((tab) => tab.id)).toContain(
    "sidebar:plugin:formatter:chat",
  );
  expect(mock.list).toHaveBeenCalledOnce();
  expect(usePlugins.getState().items[0]?.status).toBe("running");
});
