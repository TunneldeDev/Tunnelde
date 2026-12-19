import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { ActivityBar } from "@/components/layout/sidebar/ActivityBar";
import { WorkbenchPanel } from "@/components/layout/panels/WorkbenchPanel";
import { panelPresentation } from "@/store/workspace/panelPresentation";
import { ContextMenuHost } from "@/components/ui/overlay/ContextMenu";
import { habitStorage } from "@/lib/habits/storage";
import { usePlugins } from "@/store/plugins";
import { useSsh } from "@/store/session/ssh";
import { useContextMenu } from "@/store/ui/contextMenu";
import { useToasts } from "@/store/ui/toasts";
import { useWorkspace } from "@/store/workspace";
import { useNavigation } from "@/store/workspace/navigation";
import { plugin } from "../../../fixtures/plugins";

const key = "tunnelde.panels.hiddenActivityItems";
const bar = () => screen.getByRole("navigation", { name: "Workspace" });
const icon = (name: string) => within(bar()).getByRole("button", { name });
const check = (name: string) => screen.getByRole("menuitemcheckbox", { name });
const restore = () => screen.getByRole("menuitem", { name: "Restore default icons" });
const mount = () =>
  render(
    <>
      <ActivityBar />
      <ContextMenuHost />
    </>,
  );

beforeEach(() => {
  localStorage.clear();
  useContextMenu.setState({ menu: null });
  useNavigation.setState({
    activeSidebar: "hosts",
    sidebarVisible: true,
    visitedSidebars: ["hosts"],
  });
  usePlugins.setState({ items: [] });
});

it("hides the active icon from its own menu without closing the panel or disconnecting SSH", () => {
  useSsh.setState({
    sessions: [
      {
        id: "live",
        title: "Server",
        hostId: "one",
        address: "example.org",
        cols: 80,
        rows: 24,
        connectedAt: 1,
      },
    ],
  });
  const disconnect = vi.spyOn(useSsh.getState(), "disconnect");
  const ssh = useSsh.getState();
  const workspace = useWorkspace.getState();
  const navigation = useNavigation.getState();
  const first = mount();
  expect(
    fireEvent.contextMenu(icon("Hosts").querySelector("svg")!, { clientX: 23, clientY: 41 }),
  ).toBe(false);
  expect(screen.getByRole("menu", { name: "Manage sidebar icons" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "Move into workspace" })).toBeTruthy();
  expect(restore()).toHaveProperty("disabled", true);
  expect(check("Hosts").getAttribute("aria-checked")).toBe("true");
  fireEvent.click(check("Hosts"));
  expect(screen.queryByRole("button", { name: "Hosts" })).toBeNull();
  expect(document.activeElement).toBe(bar());
  expect(useNavigation.getState()).toBe(navigation);
  expect(useWorkspace.getState()).toBe(workspace);
  expect(useSsh.getState()).toBe(ssh);
  expect(disconnect).not.toHaveBeenCalled();
  first.unmount();
  mount();
  fireEvent.contextMenu(bar().querySelector(".activitybar__spacer")!);
  expect(screen.queryByRole("menuitem", { name: "Move into workspace" })).toBeNull();
  expect(check("Hosts").getAttribute("aria-checked")).toBe("false");
  fireEvent.click(check("Hosts"));
  expect(icon("Hosts").getAttribute("aria-expanded")).toBe("true");
});

it("uses stable plugin and view IDs across discovery, renames and temporary removal without starting plugins", () => {
  const start = vi.spyOn(usePlugins.getState(), "start");
  const stop = vi.spyOn(usePlugins.getState(), "stop");
  const chat = { id: "chat", title: "Assistant", location: "sidebar" } as const;
  const first = {
    ...plugin,
    views: [chat, { ...chat, id: "other", title: "Other" }],
  };
  const second = { ...plugin, id: "other", views: [chat] };
  usePlugins.setState({
    items: [
      first,
      second,
      { ...plugin, id: "disabled", enabled: false, views: [{ ...chat, title: "Disabled" }] },
      { ...plugin, id: "provider", views: [{ ...chat, provider: "hostList", title: "Provider" }] },
      { ...plugin, id: "page", views: [{ ...chat, location: "workspace", title: "Page" }] },
    ],
  });
  mount();
  fireEvent.contextMenu(bar());
  for (const name of ["Disabled", "Provider", "Page", "Output"])
    expect(screen.queryByRole("menuitemcheckbox", { name })).toBeNull();
  const duplicates = screen.getAllByRole("menuitemcheckbox", { name: "Assistant" });
  expect(duplicates).toHaveLength(2);
  expect(duplicates[0]?.textContent).toContain("formatter");
  fireEvent.click(duplicates[0]!);
  expect(icon("Assistant")).toBeTruthy();
  expect(icon("Other")).toBeTruthy();
  act(() => usePlugins.setState({ items: [] }));
  fireEvent.contextMenu(bar());
  expect(screen.queryByRole("menuitemcheckbox", { name: "Assistant" })).toBeNull();
  fireEvent.click(check("Forwarding"));
  act(() =>
    usePlugins.setState({
      items: [
        second,
        {
          ...first,
          views: [
            { ...chat, title: "Renamed" },
            { ...chat, id: "new", title: "New view" },
          ],
        },
      ],
    }),
  );
  expect(screen.queryByRole("button", { name: "Renamed" })).toBeNull();
  expect(icon("New view")).toBeTruthy();
  fireEvent.contextMenu(bar());
  expect(check("Renamed").getAttribute("aria-checked")).toBe("false");
  fireEvent.click(restore());
  expect(icon("Renamed")).toBeTruthy();
  expect(icon("Forwarding")).toBeTruthy();
  expect(start).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});

it("keeps keyboard recovery available after hiding every icon and restores only icons", () => {
  localStorage.setItem("tunnelde.panels.tasks.pinned", "true");
  mount();
  const settings = icon("Settings");
  settings.focus();
  fireEvent.keyDown(settings, { key: "F10", shiftKey: true });
  expect(document.activeElement).toBe(check("Hosts"));
  fireEvent.keyDown(check("Hosts"), { key: "Escape" });
  expect(document.activeElement).toBe(settings);
  const labels = within(bar())
    .getAllByRole("button")
    .map((item) => item.getAttribute("aria-label")!);
  for (const [index, label] of labels.entries()) {
    const button = icon(label);
    button.focus();
    fireEvent.keyDown(button, { key: "ContextMenu" });
    for (let i = 0; i < index; i++)
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(check(label));
    fireEvent.keyDown(document.activeElement!, { key: " " });
    expect(screen.queryByRole("button", { name: label })).toBeNull();
  }
  fireEvent.click(icon("Manage sidebar icons"));
  expect(
    screen
      .getAllByRole("menuitemcheckbox")
      .every((item) => item.getAttribute("aria-checked") === "false"),
  ).toBe(true);
  fireEvent.keyDown(document.activeElement!, { key: "End" });
  expect(document.activeElement).toBe(restore());
  fireEvent.keyDown(restore(), { key: "Enter" });
  for (const label of labels) expect(icon(label)).toBeTruthy();
  expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem("tunnelde.panels.tasks.pinned")).toBe("true");
});

it("accepts only recognized IDs and reacts to a panel habit reset while mounted", () => {
  localStorage.setItem(key, "{");
  mount();
  expect(icon("Hosts")).toBeTruthy();
  act(() =>
    habitStorage.setItem(key, JSON.stringify(["hosts", "hosts", "unknown", "plugin:bad", false])),
  );
  expect(screen.queryByRole("button", { name: "Hosts" })).toBeNull();
  fireEvent.contextMenu(bar());
  fireEvent.click(check("Settings"));
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(["hosts", "settings"]);
  act(() => habitStorage.removeItem(key));
  expect(icon("Settings")).toBeTruthy();
  expect(icon("Hosts")).toBeTruthy();
});

it("keeps an unpinned floating panel open on a right-click but still dismisses it on an outside click", () => {
  const panel = panelPresentation("tasks");
  panel.setState({ open: true, pinned: false });
  mount();
  render(
    <WorkbenchPanel view="tasks" location="floating" visible>
      Task list
    </WorkbenchPanel>,
  );
  fireEvent(bar(), new MouseEvent("pointerdown", { bubbles: true, button: 2 }));
  fireEvent.contextMenu(bar());
  fireEvent.click(check("Background tasks"));
  expect(panel.getState().open).toBe(true);
  fireEvent(bar(), new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  expect(panel.getState().open).toBe(false);
});

it("retains the visible icon and explains a failed cache write", () => {
  mount();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  fireEvent.contextMenu(bar());
  fireEvent.click(check("Hosts"));
  expect(icon("Hosts")).toBeTruthy();
  expect(useToasts.getState().items.at(-1)).toMatchObject({
    variant: "error",
    message: expect.stringContaining("sidebar icon"),
  });
});
