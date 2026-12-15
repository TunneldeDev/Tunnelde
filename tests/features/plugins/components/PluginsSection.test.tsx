import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  api: {
    pluginsList: vi.fn(),
    pluginOpenDir: vi.fn(),
    pluginPickArchive: vi.fn(),
    pluginPickFolder: vi.fn(),
    pluginInspect: vi.fn(),
    pluginInstall: vi.fn(),
    pluginSetEnabled: vi.fn(),
  },
  fetch: vi.fn(),
}));
vi.mock("@/lib/api/ipc", () => ({ api: mock.api, isTauri: () => false }));
vi.mock("@/lib/plugins/runtime/marketplace", () => ({
  MARKETPLACE_INDEX_URL: "https://official.example/index.json",
  fetchMarketplace: mock.fetch,
}));
import i18n from "@/i18n/i18n";
import { PluginsSidebar } from "@/features/plugins/components/PluginsSidebar";
import { usePlugins } from "@/store/plugins";
import { useMarketplace } from "@/store/plugins/marketplace";
import { useWorkspace } from "@/store/workspace";
import {
  catalogue,
  config,
  deferred,
  entry,
  official,
  plugin,
  themePack,
} from "../../../fixtures/plugins";

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("en-US");
  useMarketplace.setState({
    ...useMarketplace.getInitialState(),
    config: config(),
    ready: true,
    scope: "installed",
  });
  usePlugins.setState({ ...usePlugins.getInitialState() });
  mock.api.pluginsList.mockResolvedValue([plugin]);
  mock.fetch.mockResolvedValue([]);
  mock.api.pluginPickArchive.mockResolvedValue("C:/plugins/formatter.zip");
  mock.api.pluginPickFolder.mockResolvedValue(null);
  mock.api.pluginInspect.mockResolvedValue(plugin);
  mock.api.pluginInstall.mockResolvedValue(plugin);
  mock.api.pluginSetEnabled.mockResolvedValue({ ...plugin, enabled: false });
});

describe("installed plugins sidebar", () => {
  it("allows local installation of a manifest v2 dependency package", async () => {
    mock.api.pluginInspect.mockResolvedValue({ ...plugin, apiVersion: 2 });
    mock.api.pluginInstall.mockResolvedValue({ ...plugin, apiVersion: 2 });
    render(<PluginsSidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /archive/i }));
    await within(dialog).findByText("Formatter", { selector: "strong" });
    const install = within(dialog).getByRole("button", { name: "Install" }) as HTMLButtonElement;
    expect(install.disabled).toBe(false);
    expect(within(dialog).queryByRole("alert")).toBeNull();
    fireEvent.click(install);
    await waitFor(() =>
      expect(mock.api.pluginInstall).toHaveBeenCalledWith("C:/plugins/formatter.zip"),
    );
  });
  it("offers cancellation directly on a marketplace row while installation is active", async () => {
    const cancel = vi.fn(async () => {});
    useMarketplace.setState({
      catalogues: { official: catalogue() },
      load: vi.fn(async () => {}),
      tasks: { [entry.id]: { taskId: "install-1", phase: "downloading", received: 10, total: 20 } },
      cancel,
    });
    usePlugins.setState({ items: [plugin], load: vi.fn(async () => {}) });
    render(<PluginsSidebar />);
    fireEvent.click(screen.getByRole("tab", { name: "Marketplace" }));
    const row = await screen.findByText("Formatter", { selector: "strong" });
    const article = row.closest("article")!;
    const actions = article.querySelector(".extension-row__actions")!;
    const buttons = [...actions.querySelectorAll<HTMLButtonElement>(".td-btn")];
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Cancel download",
      "Update",
      "Disable",
    ]);
    expect(buttons.every((button) => button.classList.contains("td-btn--sm"))).toBe(true);
    expect(buttons.every((button) => button.classList.contains("td-btn--secondary"))).toBe(true);
    expect(buttons.some((button) => button.classList.contains("td-btn--ghost"))).toBe(false);
    fireEvent.click(within(article).getByRole("button", { name: "Cancel download" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith(entry.id));
  });

  it("pages large lists and resets to the first page when filtering tags", async () => {
    mock.api.pluginsList.mockResolvedValue(
      Array.from({ length: 55 }, (_, i) => ({
        ...plugin,
        id: `p${i}`,
        name: `Plugin ${i}`,
        tags: [i % 2 ? "tools" : "preview"],
      })),
    );
    render(<PluginsSidebar />);
    await screen.findByText("Plugin 0", { selector: "strong" });
    expect(document.querySelectorAll(".extension-row").length).toBe(24);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Plugin 24", { selector: "strong" })).toBeTruthy();
    expect(screen.queryByText("Plugin 0", { selector: "strong" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Filter tag: preview" })[0]!);
    expect(useMarketplace.getState()).toMatchObject({ query: "@tag:preview", tag: "", page: 0 });
    expect(screen.getByText("Plugin 0", { selector: "strong" })).toBeTruthy();
    expect(screen.queryByText("Plugin 1", { selector: "strong" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Search plugins" }), {
      target: { value: "@tag:preview p54" },
    });
    expect(document.querySelectorAll(".extension-row").length).toBe(1);
    expect(screen.getByText("Plugin 54", { selector: "strong" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Plugin pages" })).toBeNull();
  });

  it("distinguishes theme packs and previews their themes before local installation", async () => {
    mock.api.pluginsList.mockResolvedValue([themePack]);
    mock.api.pluginInspect.mockResolvedValue(themePack);
    render(<PluginsSidebar />);
    expect(await screen.findByText("Declarative pack")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /archive/i }));
    expect(await within(dialog).findByText("Cobalt Dusk")).toBeTruthy();
    expect(within(dialog).getByText("Porcelain")).toBeTruthy();
    expect(within(dialog).queryByText(/contains executable code/)).toBeNull();
    expect(
      (within(dialog).getByRole("button", { name: "Install" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
  it("searches installed metadata and opens details without expanding controls in the sidebar", async () => {
    const open = vi.fn();
    useWorkspace.setState({ openPluginDetail: open });
    render(<PluginsSidebar />);
    const name = await screen.findByText("Formatter", { selector: "strong" });
    fireEvent.click(name.closest("button")!);
    expect(open).toHaveBeenCalledWith("local", plugin.id, plugin.name);
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(screen.queryByText("JSON tool")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Search plugins" }), {
      target: { value: "nothing" },
    });
    expect(screen.getByText("No matches")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Search plugins" }), {
      target: { value: "local json" },
    });
    expect(screen.getByText("Formatter", { selector: "strong" })).toBeTruthy();
  });

  it("lets users disable an installed plugin from its marketplace row", async () => {
    mock.fetch.mockResolvedValue([entry]);
    useMarketplace.setState({
      scope: "market",
      catalogues: { official: catalogue() },
    });
    usePlugins.setState({ items: [plugin] });
    render(<PluginsSidebar />);
    const disable = await screen.findByRole("button", { name: "Disable" });
    const update = screen.getByRole("button", { name: "Update" });
    expect(update.classList.contains("td-btn--primary")).toBe(true);
    expect(disable.classList.contains("td-btn--secondary")).toBe(true);
    expect(disable.classList.contains("td-btn--sm")).toBe(true);
    fireEvent.click(disable);
    await waitFor(() => expect(mock.api.pluginSetEnabled).toHaveBeenCalledWith(plugin.id, false));
  });

  it("uses one primary action for a disabled plugin without an update", async () => {
    mock.fetch.mockResolvedValue([{ ...entry, version: plugin.version }]);
    useMarketplace.setState({
      scope: "market",
      catalogues: { official: catalogue(official, [{ ...entry, version: plugin.version }]) },
    });
    usePlugins.setState({
      items: [{ ...plugin, enabled: false }],
      load: vi.fn(async () => {}),
    });
    render(<PluginsSidebar />);
    const enable = await screen.findByRole("button", { name: "Enable" });
    expect(enable.classList.contains("td-btn--primary")).toBe(true);
    expect(screen.queryByRole("button", { name: "Disable" })).toBeNull();
  });

  it("supports conventional tab and row keyboard navigation", async () => {
    mock.api.pluginsList.mockResolvedValue([plugin, { ...plugin, id: "second", name: "Second" }]);
    render(<PluginsSidebar />);
    const first = (await screen.findByText("Formatter", { selector: "strong" })).closest("button")!;
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      screen.getByText("Second", { selector: "strong" }).closest("button"),
    );
    const installed = screen.getByRole("tab", { name: /Installed/ });
    fireEvent.keyDown(installed, { key: "Home" });
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Marketplace" }));
    await waitFor(() => expect(screen.getByText("No plugins published yet")).toBeTruthy());
    fireEvent.keyDown(screen.getByRole("tab", { name: "Marketplace" }), { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: /Updates/ }));
  });

  it("inspects a picked archive before installing and refreshes the same path when picked again", async () => {
    render(<PluginsSidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(
      (within(dialog).getByRole("button", { name: "Install" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    const browse = within(dialog).getByRole("button", { name: /archive/i });
    fireEvent.click(browse);
    expect(await within(dialog).findByText("Formatter", { selector: "strong" })).toBeTruthy();
    fireEvent.click(browse);
    await waitFor(() => expect(mock.api.pluginInspect).toHaveBeenCalledTimes(2));
    expect(await within(dialog).findByText("Formatter", { selector: "strong" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));
    await waitFor(() =>
      expect(mock.api.pluginInstall).toHaveBeenCalledWith("C:/plugins/formatter.zip"),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps installation disabled for invalid or incompatible packages", async () => {
    mock.api.pluginInspect
      .mockRejectedValueOnce(new Error("Invalid manifest"))
      .mockResolvedValueOnce({ ...plugin, apiVersion: 99 });
    render(<PluginsSidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /archive/i }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /archive/i }));
    expect(
      await within(dialog).findByText("This plugin requires an unsupported plugin API version."),
    ).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Install" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(mock.api.pluginInstall).not.toHaveBeenCalled();
  });

  it("ignores an outdated inspection response after another package is chosen", async () => {
    const old = deferred<typeof plugin>();
    mock.api.pluginInspect
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ ...plugin, name: "Replacement" });
    mock.api.pluginPickFolder.mockResolvedValue("C:/plugins/replacement");
    render(<PluginsSidebar />);
    fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /archive/i }));
    await waitFor(() => expect(mock.api.pluginInspect).toHaveBeenCalledOnce());
    fireEvent.click(within(dialog).getByRole("button", { name: /folder/i }));
    expect(await within(dialog).findByText("Replacement", { selector: "strong" })).toBeTruthy();
    await act(async () => old.resolve(plugin));
    expect(within(dialog).queryByText("Formatter", { selector: "strong" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mock.api.pluginInstall).not.toHaveBeenCalled();
  });
});

describe("plugins browser native scrolling", () => {
  it("uses a native overflow container without a simulated rail or wheel interception", async () => {
    render(<PluginsSidebar />);
    await screen.findByText("Formatter", { selector: "strong" });
    const list = document.querySelector<HTMLElement>(".plugins-browser__list")!;
    expect(list.classList.contains("td-scroll-area")).toBe(true);
    expect(list.querySelector(".td-scroll-area__track")).toBeNull();
    expect(list.querySelector(".td-scroll-area__thumb")).toBeNull();
    const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    fireEvent(list, wheel);
    expect(wheel.defaultPrevented).toBe(false);
  });
});
