import { useState } from "react";
import { create } from "zustand";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import {
  KeyboardShortcutsView,
  type KeyboardShortcutsData,
  type KeyboardShortcutsServices,
} from "@/features/settings/components/KeyboardShortcutsView";
import { changeShortcutSettings } from "@/features/settings/data/shortcutMutations";
import { SHORTCUT_COMMANDS, type ShortcutCommand } from "@/lib/keyboard/registry";

vi.mock("@/store/preferences/settings", () => {
  throw new Error("Shortcut view imported main settings owner");
});
vi.mock("@/store/preferences/shortcutConflicts", () => {
  throw new Error("Shortcut view imported main conflicts owner");
});
vi.mock("@/store/plugins", () => {
  throw new Error("Shortcut view imported main plugin owner");
});
vi.mock("@/store/ui/dialogs", () => {
  throw new Error("Shortcut view imported main consent owner");
});
vi.mock("@/lib/api/ipc", () => {
  throw new Error("Shortcut view imported direct IPC");
});

function fixture() {
  const state = create<KeyboardShortcutsData>(() => ({
    definitions: SHORTCUT_COMMANDS,
    plugins: [],
    overrides: {},
    rules: {},
    showDetails: false,
    saving: false,
    query: "page.settings",
    queryRequest: 0,
  }));
  const captured = new Map<string, unknown>();
  const services: KeyboardShortcutsServices = {
    useData: state,
    useViewState<T>(key: string, initial: T) {
      const [value, setValue] = useState<T>(() =>
        captured.has(key) ? (captured.get(key) as T) : initial,
      );
      captured.set(key, value);
      return [value, setValue];
    },
    useBusyGuard: vi.fn(),
    setQuery: vi.fn((query, request) => {
      if (request === state.getState().queryRequest) state.setState({ query });
    }),
    change: vi.fn(async () => true),
    confirm: vi.fn(),
  };
  const mount = () => render(<KeyboardShortcutsView services={services} />);
  return { state, services, captured, mount };
}
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe("keyboard settings document-local boundary", () => {
  it("does not rescan unrelated bindings for every command on open and conflict search", () => {
    const owner = fixture();
    let reads = 0;
    const definitions = ["Mod", "Alt", "Mod+Shift"].flatMap((modifier) =>
      Array.from({ length: 24 }, (_, index): ShortcutCommand => {
        const key = `${modifier}+F${index + 1}`;
        return {
          id: `command.${key}`,
          label: "",
          title: `Demo: ${key}`,
          plugin: { id: "demo" },
          scope: "workbench",
          get defaults() {
            reads++;
            return [key];
          },
        };
      }),
    );
    owner.state.setState({ definitions, query: "" });
    const { container } = owner.mount();
    expect(container.querySelectorAll('[role="listitem"]')).toHaveLength(definitions.length);
    fireEvent.change(screen.getByRole("textbox", { name: "Search commands or shortcuts" }), {
      target: { value: "@is:conflict @plugins:demo" },
    });
    expect(screen.queryByRole("listitem")).toBeNull();
    // Count actual binding reads instead of timing React or the test machine.
    expect(reads).toBeLessThan(definitions.length * 10);
  });

  it("keeps scope, aliases and all bindings in conflict results across owner updates", () => {
    const owner = fixture();
    const editor: ShortcutCommand = {
      id: "editor.action",
      label: "",
      title: "Editor action",
      scope: "editor",
      defaults: ["F2", "Mod+Comma"],
    };
    const files: ShortcutCommand = {
      ...editor,
      id: "files.action",
      title: "Files action",
      scope: "files",
      defaults: ["F2"],
    };
    const plugin: ShortcutCommand = {
      ...editor,
      id: "plugin.action",
      title: "Demo: action",
      plugin: { id: "demo" },
      scope: "workbench",
      defaults: ["Ctrl+,"],
    };
    owner.state.setState({
      definitions: [editor, files, plugin],
      rules: { [editor.id]: { F2: { priority: 200, propagation: "consume" } } },
      query: "@is:conflict @plugins:demo",
    });
    const { container } = owner.mount();
    const results = () => [...container.querySelectorAll("code")].map((node) => node.textContent);
    expect(results()).toEqual([editor.id, plugin.id]);
    expect(container.querySelectorAll(".is-conflict")).toHaveLength(2);
    act(() => owner.state.setState({ overrides: { [plugin.id]: ["F2"] } }));
    expect(results()).toEqual([editor.id, files.id, plugin.id]);
    expect(container.querySelectorAll(".is-conflict")).toHaveLength(3);
    act(() => owner.state.setState({ definitions: [editor, files] }));
    expect(results()).toEqual([]);
    act(() => owner.state.setState({ queryRequest: 1, query: "@is:modified" }));
    expect(results()).toEqual([editor.id]);
    act(() => owner.state.setState({ rules: {} }));
    expect(results()).toEqual([]);
  });

  it("shows both sides of Windows terminal editing and tab shortcut conflicts", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    const owner = fixture();
    owner.state.setState({
      overrides: { "terminal.deleteLineStart": ["Ctrl+W"], "terminal.wordLeft": ["Mod+2"] },
      rules: {
        "terminal.deleteLineStart": { "Ctrl+W": { priority: 100, propagation: "consume" } },
      },
      query: "@is:conflict",
    });
    const { container } = owner.mount();
    const ids = () => [...container.querySelectorAll("code")].map((node) => node.textContent);
    expect(ids()).toEqual([
      "tab.close",
      "tab.focus2",
      "terminal.wordLeft",
      "terminal.deleteLineStart",
    ]);
    act(() => owner.state.setState({ overrides: {}, rules: {} }));
    expect(ids()).toEqual([]);
  });

  it("keeps IME preedit local, commits once, and ignores late same-request projections", async () => {
    const owner = fixture();
    owner.state.setState({
      definitions: SHORTCUT_COMMANDS.map((command) =>
        command.id === "page.settings" ? { ...command, title: "设置" } : command,
      ),
    });
    const setQuery = vi.mocked(owner.services.setQuery).mockImplementation(() => {});
    owner.mount();
    const search = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Search commands or shortcuts",
    });
    search.setSelectionRange(0, search.value.length);
    fireEvent.compositionStart(search);
    fireEvent.input(search, { target: { value: "s" }, isComposing: true });
    fireEvent.input(search, { target: { value: "shezhi" }, isComposing: true });
    act(() => owner.state.setState({ query: "old echo" }));
    expect(search.value).toBe("shezhi");
    expect(screen.getByText("page.settings")).toBeTruthy();
    expect(setQuery).not.toHaveBeenCalled();

    // WebKit can fire compositionend before final input changes the DOM.
    await act(async () => {
      fireEvent.compositionEnd(search, { data: "设置" });
      fireEvent.input(search, { target: { value: "设置" } });
    });
    expect(setQuery.mock.calls).toEqual([["设置", 0]]);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("设置", { selector: "strong" })).toBeTruthy();
    act(() => owner.state.setState({ query: "page.settings" }));
    expect(search.value).toBe("设置");

    search.setSelectionRange(2, 2);
    fireEvent.compositionStart(search);
    fireEvent.input(search, { target: { value: "设置pin" }, isComposing: true });
    await act(async () => fireEvent.compositionEnd(search, { data: "" }));
    expect(search.value).toBe("设置");
    expect(setQuery).toHaveBeenCalledOnce();

    fireEvent.compositionStart(search);
    fireEvent.input(search, { target: { value: "设置pin" }, isComposing: true });
    await act(async () => {
      fireEvent.compositionEnd(search, { data: "拼" });
      owner.state.setState({ query: "@is:conflict", queryRequest: 1 });
    });
    expect(setQuery).toHaveBeenCalledOnce();
    expect(screen.getByRole("textbox", { name: "Search commands or shortcuts" })).toHaveProperty(
      "value",
      "@is:conflict",
    );
  });

  it("captures a recorded binding across remount and retains the recorder after a rejected save", async () => {
    const owner = fixture();
    const view = owner.mount();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Settings Ctrl+," }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Press a shortcut" }), {
      key: "y",
      ctrlKey: true,
    });
    view.unmount();
    owner.mount();
    expect(screen.getByRole("textbox", { name: "Press a shortcut" })).toHaveProperty(
      "value",
      "Ctrl+Y",
    );
    vi.mocked(owner.services.change).mockResolvedValueOnce(false);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(screen.getByRole("textbox", { name: "Press a shortcut" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(owner.services.change).toHaveBeenLastCalledWith({
      kind: "bind",
      id: "page.settings",
      previous: "Mod+Comma",
      binding: "Mod+Y",
    });
    expect(screen.queryByRole("textbox", { name: "Press a shortcut" })).toBeNull();
  });

  it("captures an unfinished advanced-rule draft without persisting invalid priority", async () => {
    const owner = fixture();
    const view = owner.mount();
    fireEvent.click(screen.getByRole("button", { name: "Advanced shortcut settings: Settings" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Priority" }), {
      target: { value: "-" },
    });
    view.unmount();
    owner.mount();
    expect(screen.getByRole("spinbutton", { name: "Priority" })).toHaveProperty("value", "");
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    expect(owner.services.change).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Priority" }), {
      target: { value: "250" },
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(owner.services.change).toHaveBeenCalledWith({
      kind: "rules",
      id: "page.settings",
      value: { "Mod+Comma": { priority: 250, propagation: "consume" } },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("delegates filters and destructive reset consent to the owner", async () => {
    const owner = fixture();
    owner.state.setState({ overrides: { "page.settings": ["Mod+Y"] } });
    owner.mount();
    fireEvent.click(screen.getByRole("checkbox", { name: "Modified" }));
    expect(owner.services.setQuery).toHaveBeenCalledWith("page.settings @is:modified", 0);
    expect(screen.getByRole("textbox", { name: "Search commands or shortcuts" })).toHaveProperty(
      "value",
      "page.settings @is:modified",
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset all shortcuts" }));
    expect(owner.services.change).not.toHaveBeenCalled();
    await act(async () => vi.mocked(owner.services.confirm).mock.calls[0]![0].onConfirm());
    expect(owner.services.change).toHaveBeenCalledWith({ kind: "reset", id: null });
  });

  it("guards an in-flight save against background release", async () => {
    const owner = fixture();
    let finish!: (value: boolean) => void;
    vi.mocked(owner.services.change).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    owner.mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete: Settings Ctrl+," }));
    expect(owner.services.useBusyGuard).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("button", { name: "Delete: Settings Ctrl+," })).toHaveProperty(
      "disabled",
      true,
    );
    await act(async () => finish(true));
    expect(owner.services.useBusyGuard).toHaveBeenLastCalledWith(false);
  });

  it("merges one binding and transfers its rule without replacing unrelated owner changes", () => {
    const settings = {
      keyboardShortcuts: { "page.settings": ["Mod+Comma"], "palette.open": ["F2"] },
      shortcutRules: {
        "page.settings": { "Mod+Comma": { priority: 200, propagation: "continue" as const } },
        "palette.open": { F2: { priority: 900, propagation: "consume" as const } },
      },
    };
    expect(
      changeShortcutSettings(settings, SHORTCUT_COMMANDS, {
        kind: "bind",
        id: "page.settings",
        previous: "Mod+Comma",
        binding: "Mod+Y",
      }),
    ).toEqual({
      keyboardShortcuts: { ...settings.keyboardShortcuts, "page.settings": ["Mod+Y"] },
      shortcutRules: {
        ...settings.shortcutRules,
        "page.settings": { "Mod+Y": settings.shortcutRules["page.settings"]["Mod+Comma"] },
      },
    });
    expect(settings.keyboardShortcuts["page.settings"]).toEqual(["Mod+Comma"]);
    expect(
      changeShortcutSettings(settings, SHORTCUT_COMMANDS, {
        kind: "remove",
        id: "page.settings",
        binding: "Mod+Comma",
      }),
    ).toEqual({
      keyboardShortcuts: { ...settings.keyboardShortcuts, "page.settings": [] },
      shortcutRules: { "palette.open": settings.shortcutRules["palette.open"] },
    });
  });

  it("rejects vanished commands, stale binding edits and a fifth binding", () => {
    const settings = { keyboardShortcuts: { "page.settings": ["Mod+Y"] }, shortcutRules: {} };
    expect(changeShortcutSettings(settings, [], { kind: "reset", id: "page.settings" })).toBeNull();
    expect(
      changeShortcutSettings(settings, SHORTCUT_COMMANDS, {
        kind: "bind",
        id: "page.settings",
        previous: "Mod+Comma",
        binding: "F2",
      }),
    ).toBeNull();
    expect(
      changeShortcutSettings(
        { ...settings, keyboardShortcuts: { "page.settings": ["F1", "F2", "F3", "F4"] } },
        SHORTCUT_COMMANDS,
        { kind: "bind", id: "page.settings", previous: null, binding: "F5" },
      ),
    ).toBeNull();
  });

  it("uses bounded capture keys even for long contributed command identities", () => {
    const owner = fixture();
    const command: ShortcutCommand = {
      id: `plugin.${"a".repeat(180)}`,
      label: "",
      title: "Long command",
      scope: "workbench",
      defaults: ["F2"],
    };
    owner.state.setState({ definitions: [command], query: "" });
    owner.mount();
    fireEvent.click(
      screen.getByRole("button", { name: "Advanced shortcut settings: Long command" }),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect([...owner.captured.keys()].every((key) => key.length <= 128)).toBe(true);
  });
});
