import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import i18n from "@/i18n/i18n";
import { TabStrip } from "@/components/layout/panes/PaneTabStrip";
import { ContextMenuHost } from "@/components/ui/overlay/ContextMenu";
import { useWorkspace } from "@/store/workspace";
import { serializeWorkspace } from "@/store/workspace/serialize";
import { useSsh } from "@/store/session/ssh";
import { useContextMenu } from "@/store/ui/contextMenu";
import { buildQuickAccessResults } from "@/features/quickAccess/data/results";
import { filterQuickAccessResults } from "@/features/quickAccess/data/filter";
import { quickAccessQuery } from "@/features/quickAccess/data/query";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import type { SshSession } from "@/lib/api/types";

const session = (id: string): SshSession => ({
  id,
  hostId: "h",
  title: "Build server",
  address: "worker@localhost",
  cols: 80,
  rows: 25,
  connectedAt: 0,
});
const workspace = useWorkspace.getState;
beforeEach(() => {
  useWorkspace.setState(useWorkspace.getInitialState());
  useContextMenu.getState().close();
  const sessions = [session("one"), session("two")];
  useSsh.setState({ sessions, history: [] });
  for (const item of sessions) workspace().openTerminal(item);
});
function Strip() {
  const pane = useWorkspace((state) => state.panes[0]!);
  return (
    <>
      <TabStrip pane={pane} />
      <ContextMenuHost />
    </>
  );
}
function edit() {
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename terminal tab" }));
  return screen.getByRole<HTMLInputElement>("textbox", { name: "Tab alias" });
}
const search = (text: string) => {
  const { parsedQuery } = quickAccessQuery(text);
  const { items } = buildQuickAccessResults({
    mode: "files",
    definitions: [],
    t: i18n.t.bind(i18n),
    settings: DEFAULT_SETTINGS,
    hosts: [],
    tabs: workspace().tabs,
    result: null,
    searchKey: "",
    path: undefined,
    entries: {},
    activeTabId: workspace().activeId,
    needle: "",
    sessionId: null,
    parsedQuery,
    plugins: [],
  });
  return filterQuickAccessResults(items, parsedQuery, "files");
};

it("renames the clicked background tab and keeps its host and sibling independently searchable", async () => {
  render(<Strip />);
  const [first, other] = screen.getAllByRole("tab");
  fireEvent.contextMenu(first!);
  const box = edit();
  expect(box.placeholder).toBe("Build server");
  fireEvent.change(box, { target: { value: "  构建日志 🐚  " } });
  fireEvent.keyDown(box, { key: "Enter", isComposing: true });
  expect(workspace().tabs[0]?.terminalAlias).toBeUndefined();
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(first!.textContent).toBe("构建日志 🐚");
  expect(first!.title).toBe("构建日志 🐚 · Build server");
  expect(other!.textContent).toBe("Build server");
  expect(workspace().activeId).toBe("terminal:two");
  expect(useSsh.getState().sessions).toEqual([session("one"), session("two")]);
  expect(JSON.stringify(serializeWorkspace(workspace()))).not.toContain("构建日志");
  expect(search("构建日志").map((row) => row.id)).toEqual(["tab:terminal:one"]);
  expect(search("Build server").map((row) => row.title)).toEqual(["构建日志 🐚", "Build server"]);
});

it("cancels edits, preserves aliases on host rename, and resets to the latest name", async () => {
  workspace().setTerminalAlias("terminal:two", "Logs");
  render(<Strip />);
  const active = screen.getAllByRole("tab")[1]!;
  const more = () => fireEvent.click(screen.getByRole("button", { name: "More" }));
  more();
  const box = edit();
  expect(box.value).toBe("Logs");
  fireEvent.change(box, { target: { value: "other" } });
  fireEvent.keyDown(box, { key: "Escape" });
  expect(active.textContent).toBe("Logs");
  act(() => useSsh.getState().renameHost("h", "Builder"));
  expect(active.title).toBe("Logs · Builder");
  expect(screen.getAllByRole("tab")[0]!.textContent).toBe("Builder");
  more();
  edit();
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(active.textContent).toBe("Builder");
  expect(workspace().tabs[1]?.terminalAlias).toBeUndefined();
});

it("rejects control characters and oversized labels, including at the store boundary", () => {
  const set = (value: string) => workspace().setTerminalAlias("terminal:one", value);
  set("🐚".repeat(32));
  for (const invalid of [
    "🐚".repeat(33),
    "bad\ntext",
    "\u0085",
    "\u202e",
    "\u2068",
    "\u2028",
    "\ud800",
  ])
    expect(() => set(invalid)).toThrow("invalid:terminalAlias");
  expect(workspace().tabs[0]?.terminalAlias).toBe("🐚".repeat(32));
  set("   ");
  expect(workspace().tabs[0]?.terminalAlias).toBeUndefined();
  render(<Strip />);
  fireEvent.contextMenu(screen.getAllByRole("tab")[0]!);
  const box = edit();
  fireEvent.change(box, { target: { value: "\u202ehidden" } });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
  expect(box.getAttribute("aria-invalid")).toBe("true");
});

it("does not apply a pending rename to another tab, a new session, or a non-terminal", () => {
  render(<Strip />);
  fireEvent.contextMenu(screen.getAllByRole("tab")[0]!);
  const box = edit();
  fireEvent.change(box, { target: { value: "Pending" } });
  act(() => {
    useWorkspace.setState((state) => ({
      tabs: state.tabs.filter((tab) => tab.id !== "terminal:one"),
    }));
    workspace().openTerminal(session("new"));
    workspace().openPage("settings");
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => workspace().setTerminalAlias(workspace().activeId!, "Ignored"));
  expect(workspace().tabs.every((tab) => !tab.terminalAlias)).toBe(true);
  fireEvent.contextMenu(screen.getAllByRole("tab").at(-1)!);
  expect(screen.queryByRole("menuitem", { name: "Rename terminal tab" })).toBeNull();
});
