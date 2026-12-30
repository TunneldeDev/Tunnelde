import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { KeyboardShortcuts } from "@/features/settings/keyboard/KeyboardShortcuts";
import { bindShortcutProvider, dispatchShortcuts } from "@/lib/keyboard/routing";
import * as actions from "@/lib/keyboard/actions";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { usePlugins } from "@/store/plugins";
import { useSettings } from "@/store/preferences/settings";
import { useShortcutConflicts } from "@/store/preferences/shortcutConflicts";

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  useSettings.setState({
    settings: { ...DEFAULT_SETTINGS },
    saving: false,
    update: vi.fn(async () => true),
  });
  usePlugins.setState({ items: [] });
  useShortcutConflicts.setState({ query: "", request: 0 });
});

const search = () => screen.getByRole("textbox", { name: "Search commands or shortcuts" });
const choose = (field: string, name: string) => {
  fireEvent.click(screen.getByRole("button", { name: field }));
  fireEvent.click(screen.getByRole("option", { name }));
};
const order = () =>
  within(screen.getByRole("list", { name: "Command order" }))
    .getAllByRole("listitem")
    .map((row) => row.querySelector("code")?.textContent);

describe("read-only shortcut inspector", () => {
  it("isolates recording, auto-repeat, selection and preview controls from window and scoped commands", async () => {
    const global = vi.spyOn(actions, "runWorkbenchCommand").mockReturnValue(true);
    const provide = vi.fn(() => []);
    const capture = (event: KeyboardEvent) => dispatchShortcuts(event);
    const { container } = render(<KeyboardShortcuts />);
    const unbind = bindShortcutProvider(container, provide);
    window.addEventListener("keydown", capture, true);
    try {
      const record = screen.getByRole("button", { name: "Record shortcut" });
      const input = search();
      const combination = { key: "k", ctrlKey: true, code: "KeyK" };
      fireEvent.click(record);
      expect(fireEvent.keyDown(record, combination)).toBe(false);
      expect(document.activeElement).toBe(input);
      expect(fireEvent.keyDown(input, { ...combination, repeat: true })).toBe(false);
      fireEvent.keyUp(input, combination);
      expect(input).toHaveProperty("value", "@key:Ctrl+K");
      fireEvent.click(screen.getByText("Shortcut preview"));
      await screen.findByRole("button", { name: "Focus" });
      expect(screen.getByRole("button", { name: "Shortcut" }).textContent).toBe("Ctrl+K");
      choose("Focus", "Workbench");
      expect(order()).toEqual(["palette.open"]);
      fireEvent.keyDown(screen.getByRole("button", { name: "Focus" }), combination);
      fireEvent.keyDown(input, combination);
      choose("Shortcut", "F1");
      expect(screen.getByRole("button", { name: "Shortcut" }).textContent).toBe("F1");
      expect(order()).toEqual(["palette.open"]);
      choose("Focus", "Remote desktop");
      expect(screen.queryByRole("list", { name: "Command order" })).toBeNull();
      expect(screen.getByText(/RDP or VNC/)).toBeTruthy();
      expect(global).not.toHaveBeenCalled();
      expect(provide).not.toHaveBeenCalled();
      expect(useSettings.getState().update).not.toHaveBeenCalled();
      expect(input).toHaveProperty("value", "@key:Ctrl+K");
    } finally {
      window.removeEventListener("keydown", capture, true);
      unbind();
    }
  });

  it("shows hidden conflicts in priority order, applies live changes and leaves edit controls alone", () => {
    usePlugins.setState({
      items: [
        {
          id: "demo",
          name: "Demo",
          runtime: "node",
          views: [],
          commands: [{ id: "copy", title: "Copy", keybindings: ["Ctrl+C"] }],
        },
      ] as never,
    });
    const plugin = "plugin.c.4.demo.copy";
    useShortcutConflicts.setState({ query: "terminal.copy @source:built-in" });
    render(<KeyboardShortcuts />);
    expect(screen.queryByText(plugin)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Shortcut preview · .* · Ctrl\+C$/ }));
    expect(screen.queryByRole("textbox", { name: "Press a shortcut" })).toBeNull();
    expect(order()).toEqual(["terminal.copy", plugin]);
    expect(screen.getByText(/Skipped because there is no text selected/)).toBeTruthy();
    choose("Focus", "Terminal with selection");
    expect(screen.queryByText(/Skipped because there is no text selected/)).toBeNull();
    act(() =>
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          shortcutRules: {
            [plugin]: { "Ctrl+C": { priority: 250, propagation: "block" } },
          },
        },
      }),
    );
    expect(order()).toEqual([plugin, "terminal.copy"]);
    expect(screen.getByText(/earlier command blocks/)).toBeTruthy();
    choose("Window", "Detached window");
    expect(order()).toEqual(["terminal.copy"]);
    expect(screen.getByText(/within the view/)).toBeTruthy();
    act(() =>
      useSettings.setState({
        settings: { ...DEFAULT_SETTINGS, keyboardShortcuts: { "terminal.copy": [] } },
      }),
    );
    expect(screen.getByText(/passes to the terminal/)).toBeTruthy();
    expect(search()).toHaveProperty("value", "terminal.copy @source:built-in");
    expect(useSettings.getState().update).not.toHaveBeenCalled();
  });

  it("previews unassigned recorded keys, typed keys and the command search with no usable keys", async () => {
    render(<KeyboardShortcuts />);
    const record = screen.getByRole("button", { name: "Record shortcut" });
    fireEvent.click(record);
    fireEvent.keyDown(record, { key: "j", ctrlKey: true, altKey: true });
    fireEvent.keyUp(search(), { key: "j" });
    fireEvent.click(screen.getByText("Shortcut preview"));
    expect((await screen.findByRole("button", { name: "Shortcut" })).textContent).toBe(
      "Ctrl+Alt+J",
    );
    expect(screen.getByText(/No command matches in this context/)).toBeTruthy();
    fireEvent.change(search(), { target: { value: "ctrl+c" } });
    expect(screen.getByText(/passes to the terminal/)).toBeTruthy();
    choose("Focus", "Terminal with selection");
    expect(screen.getByText(/does not pass to the terminal/)).toBeTruthy();
    fireEvent.change(search(), { target: { value: "@is:unassigned" } });
    expect(screen.getByRole("button", { name: "Shortcut" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("list", { name: "Command order" })).toBeNull();
    expect(useSettings.getState().update).not.toHaveBeenCalled();
  });
});
