import { StrictMode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/plugins/views/components/PluginViewPage", () => ({
  PluginViewPage: ({ visible = true }: { visible?: boolean }) => (
    <div data-visible={visible}>Live plugin content</div>
  ),
}));

vi.mock("@/store/ui/toasts", () => ({ toast: vi.fn() }));

import i18n from "@/i18n/i18n";
import { api } from "@/lib/api/ipc";
import type { PluginInfo } from "@/lib/api/types";
import { PluginSidebarPanel } from "@/features/plugins/components/PluginSidebarPanel";
import { usePlugins } from "@/store/plugins";
import { useWorkspace } from "@/store/workspace";
import { toast } from "@/store/ui/toasts";
import { WorkbenchPanel } from "@/components/layout/panels/WorkbenchPanel";
import { deferred, plugin } from "../../../fixtures/plugins";

const sidebarPlugin: PluginInfo = {
  ...plugin,
  views: [{ id: "chat", title: "AI assistant", location: "sidebar", kind: "chat", icon: "bot" }],
};

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  usePlugins.getState().resetAutomaticRecovery();
  usePlugins.setState({ ...usePlugins.getInitialState(), items: [sidebarPlugin] });
  useWorkspace.setState({ tabs: [] });
  localStorage.removeItem("tunnelde.plugins.restore-on-launch");
  vi.spyOn(api, "pluginStart").mockResolvedValue({ ...sidebarPlugin, status: "running" });
  vi.spyOn(api, "pluginStop").mockResolvedValue(sidebarPlugin);
});

describe("plugin sidebar activation", () => {
  it("defers a hidden restored sidebar until visible and preserves its running view on moves", async () => {
    const panel = (visible: boolean, location: "sidebar" | "workspace" = "sidebar") => (
      <WorkbenchPanel view="plugin:formatter:chat" location={location} visible={visible}>
        <PluginSidebarPanel view="plugin:formatter:chat" visible={visible} />
      </WorkbenchPanel>
    );
    const { rerender } = await act(async () => render(panel(false)));
    expect(api.pluginStart).not.toHaveBeenCalled();
    await act(async () => rerender(panel(true)));
    expect(api.pluginStart).toHaveBeenCalledOnce();
    const content = screen.getByText("Live plugin content");
    await act(async () => {
      rerender(panel(false, "workspace"));
    });
    expect(content.dataset.visible).toBe("false");
    await act(async () => rerender(panel(true, "workspace")));
    expect(screen.getByText("Live plugin content")).toBe(content);
    expect(api.pluginStart).toHaveBeenCalledOnce();
    expect(api.pluginStop).not.toHaveBeenCalled();
  });

  it("coalesces committed effect replay and allows only one pending start", async () => {
    const pending = deferred<PluginInfo>();
    vi.mocked(api.pluginStart).mockReturnValue(pending.promise);
    await act(async () => {
      render(
        <StrictMode>
          <PluginSidebarPanel view="plugin:formatter:chat" />
        </StrictMode>,
      );
    });
    expect(api.pluginStart).toHaveBeenCalledOnce();
    const button = screen.queryByRole("button", { name: i18n.t("plugins.starting") });
    const disabled = (button as HTMLButtonElement | null)?.disabled;
    if (button) await act(async () => fireEvent.click(button));
    await act(async () => pending.resolve({ ...sidebarPlugin, status: "running" }));
    expect(api.pluginStart).toHaveBeenCalledOnce();
    expect(disabled).toBe(true);
    expect(screen.getByText("Live plugin content")).toBeTruthy();
  });

  it("bounds failed state recovery across fresh snapshots and visibility changes until retry", async () => {
    vi.mocked(api.pluginStart).mockImplementation(async () => ({
      ...sidebarPlugin,
      // Cap the broken implementation's loop so the regression fails without hanging.
      status: vi.mocked(api.pluginStart).mock.calls.length > 5 ? "running" : "failed",
      error: "Startup failed",
      views: sidebarPlugin.views.map((view) => ({ ...view })),
    }));
    const { rerender } = await act(async () =>
      render(<PluginSidebarPanel view="plugin:formatter:chat" />),
    );
    for (let snapshot = 0; snapshot < 4; snapshot += 1) {
      await act(async () => {
        usePlugins.getState().apply({
          ...sidebarPlugin,
          status: "failed",
          error: "Startup failed",
          views: sidebarPlugin.views.map((view) => ({ ...view })),
        });
      });
    }
    expect(api.pluginStart).toHaveBeenCalledTimes(3);
    expect(toast).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert").textContent).toContain("Startup failed");
    expect(screen.queryByText(i18n.t("common.loading"))).toBeNull();
    await act(async () => {
      usePlugins.getState().apply({
        ...sidebarPlugin,
        status: "failed",
        error: "Startup failed",
        views: sidebarPlugin.views.map((view) => ({ ...view })),
      });
    });
    await act(async () =>
      rerender(<PluginSidebarPanel view="plugin:formatter:chat" visible={false} />),
    );
    await act(async () => rerender(<PluginSidebarPanel view="plugin:formatter:chat" />));
    expect(api.pluginStart).toHaveBeenCalledTimes(3);
    vi.mocked(api.pluginStart).mockResolvedValue({ ...sidebarPlugin, status: "running" });
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: i18n.t("common.retry") })),
    );
    expect(api.pluginStart).toHaveBeenCalledTimes(4);
    expect(screen.getByText("Live plugin content")).toBeTruthy();
  });

  it("respects explicit stop across snapshots, hiding and remounting until an explicit start", async () => {
    const { rerender, unmount } = await act(async () =>
      render(<PluginSidebarPanel view="plugin:formatter:chat" />),
    );
    expect(api.pluginStart).toHaveBeenCalledOnce();
    await act(async () => usePlugins.getState().stop(plugin.id));
    await act(async () => usePlugins.getState().apply({ ...sidebarPlugin }));
    await act(async () =>
      rerender(<PluginSidebarPanel view="plugin:formatter:chat" visible={false} />),
    );
    await act(async () => rerender(<PluginSidebarPanel view="plugin:formatter:chat" />));
    unmount();
    await act(async () => render(<PluginSidebarPanel view="plugin:formatter:chat" />));
    expect(api.pluginStart).toHaveBeenCalledOnce();
    expect(screen.getByRole("status").textContent).toBe(i18n.t("plugins.stopped"));
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: i18n.t("plugins.start") })),
    );
    expect(api.pluginStart).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Live plugin content")).toBeTruthy();
  });

  it("keeps an explicit stop when an in-flight activation returns late", async () => {
    const pending = deferred<PluginInfo>();
    vi.mocked(api.pluginStart).mockReturnValueOnce(pending.promise);
    const { rerender } = await act(async () =>
      render(<PluginSidebarPanel view="plugin:formatter:chat" />),
    );
    expect(api.pluginStart).toHaveBeenCalledOnce();
    await act(async () => usePlugins.getState().stop(plugin.id));
    await act(async () => pending.resolve({ ...sidebarPlugin, status: "running" }));
    await act(async () =>
      rerender(<PluginSidebarPanel view="plugin:formatter:chat" visible={false} />),
    );
    await act(async () => rerender(<PluginSidebarPanel view="plugin:formatter:chat" />));
    expect(api.pluginStart).toHaveBeenCalledOnce();
    expect(usePlugins.getState().canStartAutomatically(plugin.id)).toBe(false);
    expect(screen.queryByText("Live plugin content")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(i18n.t("plugins.stopped"));
  });

  it("does not activate or offer runtime actions for a disabled plugin", async () => {
    usePlugins.setState({ items: [{ ...sidebarPlugin, enabled: false }] });
    await act(async () => render(<PluginSidebarPanel view="plugin:formatter:chat" />));
    expect(api.pluginStart).not.toHaveBeenCalled();
    expect(screen.getByText(i18n.t("plugins.disabled"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: i18n.t("plugins.start") })).toBeNull();
  });
});

describe("plugin sidebar title ownership", () => {
  it("lets the workspace tab own a docked title and restores the sidebar header when returned", () => {
    usePlugins.setState({
      items: [
        {
          ...plugin,
          status: "running",
          views: [
            { id: "chat", title: "AI assistant", location: "sidebar", kind: "chat", icon: "bot" },
          ],
        },
      ],
    });
    const tab = {
      id: "sidebar:plugin:formatter:chat",
      kind: "sidebar" as const,
      title: "AI assistant",
      hostId: null,
      pinned: false,
    };
    useWorkspace.setState({ tabs: [tab] });
    const { container, rerender } = render(
      <WorkbenchPanel view="plugin:formatter:chat" location="workspace" visible>
        <PluginSidebarPanel view="plugin:formatter:chat" />
      </WorkbenchPanel>,
    );
    expect(container.querySelector(".sidebar__head")).toBeNull();
    const content = screen.getByText("Live plugin content");
    expect(content.dataset.visible).toBe("true");
    rerender(
      <WorkbenchPanel view="plugin:formatter:chat" location="workspace" visible={false}>
        <PluginSidebarPanel view="plugin:formatter:chat" visible={false} />
      </WorkbenchPanel>,
    );
    expect(content.dataset.visible).toBe("false");
    rerender(
      <WorkbenchPanel view="plugin:formatter:chat" location="sidebar" visible>
        <PluginSidebarPanel view="plugin:formatter:chat" visible />
      </WorkbenchPanel>,
    );
    expect(content.dataset.visible).toBe("true");
    act(() => useWorkspace.setState({ tabs: [] }));
    expect(container.querySelector(".workbench-panel__head")).toBeTruthy();
    expect(screen.getByText("AI assistant")).toBeTruthy();
    expect(screen.getByText("Live plugin content")).toBe(content);
  });
});
