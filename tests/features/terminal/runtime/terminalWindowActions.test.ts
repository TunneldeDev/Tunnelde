import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  workspace: {
    tabs: [{ id: "terminal:s1", kind: "terminal" }],
    openSftp: vi.fn(),
    openHistory: vi.fn(),
    setTerminalAlias: vi.fn(),
  },
  ssh: {
    sessions: [{ id: "s1", hostId: "host1" }],
    disconnectingSessionIds: [] as string[],
    disconnect: vi.fn().mockResolvedValue(undefined),
  },
  settings: {
    settings: { recordTerminalHistory: false, terminalCommandSuggestions: true },
    update: vi.fn(),
  },
  historyList: vi.fn(),
  clipboardReadText: vi.fn().mockResolvedValue("clipboard"),
  clipboardWriteText: vi.fn(),
  record: vi.fn(),
}));
vi.mock("@/store/workspace", () => ({ useWorkspace: { getState: () => mock.workspace } }));
vi.mock("@/store/session/ssh", () => ({ useSsh: { getState: () => mock.ssh } }));
vi.mock("@/store/preferences/settings", () => ({ useSettings: { getState: () => mock.settings } }));
vi.mock("@/lib/api/ipc", () => ({ api: mock }));
vi.mock("@/lib/api/connections/history", () => ({
  shellSuggestionHistory: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/session/history", () => ({ recordTerminalCommand: mock.record }));
vi.mock("@/features/terminal/runtime/terminalWindowPublication", () => ({
  terminalDisplaySession: () => ({ id: "s1", hostId: "host1" }),
}));
import { executeTerminalWindowAction } from "@/features/terminal/runtime/terminalWindowActions";
import { shellSuggestionHistory } from "@/lib/api/connections/history";
beforeEach(() => vi.mocked(shellSuggestionHistory).mockResolvedValue([]));
const lease = { panelId: "terminal:s1", windowId: "satellite", generation: 2 };
afterEach(() => {
  vi.clearAllMocks();
  mock.settings.settings.recordTerminalHistory = false;
  mock.settings.settings.terminalCommandSuggestions = true;
  mock.ssh.disconnectingSessionIds = [];
});
it("returns bounded, unique, single-line commands only from the bound live host", async () => {
  const commands = ["git checkout demo", "git checkout demo", "deploy --prod"];
  mock.historyList.mockResolvedValue([
    { hostId: "host2", command: "other" },
    ...[
      ...commands,
      "",
      " hidden",
      "echo a\rb",
      "echo a\n",
      "echo \t",
      "echo \x1b[A",
      "echo \x7f",
      "echo \u0085",
      "echo \u202e",
      "echo \u2028a",
      "x".repeat(161),
    ].map((command) => ({ hostId: "host1", command })),
    ...Array.from({ length: 100 }, () => ({ hostId: "host1", command: "recent" })),
    { hostId: "host1", command: "too old" },
  ]);
  const request = () =>
    executeTerminalWindowAction(lease, { operation: "suggestionHistory" }, vi.fn());
  await expect(request()).resolves.toEqual({
    hostId: "host1",
    commands: ["git checkout demo", "deploy --prod", "recent"],
  });
  expect(mock.historyList).toHaveBeenCalledWith("host1", 100);
  mock.settings.settings.terminalCommandSuggestions = false;
  await expect(request()).resolves.toBeNull();
  mock.settings.settings.terminalCommandSuggestions = true;
  mock.ssh.disconnectingSessionIds = ["s1"];
  await expect(request()).resolves.toBeNull();
  expect(mock.historyList).toHaveBeenCalledOnce();
});

it("discards a history response if suggestions were disabled during the read", async () => {
  mock.historyList.mockResolvedValue([{ hostId: "host1", command: "private" }]);
  const pending = executeTerminalWindowAction(lease, { operation: "suggestionHistory" }, vi.fn());
  mock.settings.settings.terminalCommandSuggestions = false;
  await expect(pending).resolves.toBeNull();
});
it("refreshes saved commands without reopening a remote channel for each change", async () => {
  mock.ssh.sessions = [{ id: "s1", hostId: "host1" }];
  vi.mocked(shellSuggestionHistory).mockResolvedValue(["git log"]);
  mock.historyList.mockResolvedValue([]);
  const read = () =>
    executeTerminalWindowAction(lease, { operation: "suggestionHistory" }, vi.fn());
  await expect(read()).resolves.toEqual({ hostId: "host1", commands: ["git log"] });
  mock.historyList.mockResolvedValue([{ hostId: "host1", command: "pwd" }]);
  await expect(read()).resolves.toEqual({ hostId: "host1", commands: ["pwd", "git log"] });
  expect(shellSuggestionHistory).toHaveBeenCalledOnce();
  mock.ssh.sessions = [{ id: "s1", hostId: "host1" }];
  vi.mocked(shellSuggestionHistory).mockResolvedValue([]);
  await expect(read()).resolves.toEqual({ hostId: "host1", commands: ["pwd"] });
  expect(shellSuggestionHistory).toHaveBeenCalledTimes(2);
});
it("derives the bound session and routes navigation through main", async () => {
  const show = vi.fn();
  await executeTerminalWindowAction(lease, { operation: "openSftp" }, show);
  expect(show).toHaveBeenCalledOnce();
  expect(mock.workspace.openSftp).toHaveBeenCalledWith({ id: "s1", hostId: "host1" });
  await executeTerminalWindowAction(lease, { operation: "disconnect" }, show);
  expect(mock.ssh.disconnect).toHaveBeenCalledWith("s1", expect.any(Function));
});
it("changes only the alias of the leased terminal without touching the session", async () => {
  const show = vi.fn();
  const command = { operation: "setAlias", alias: "Build" } as const;
  await executeTerminalWindowAction(lease, command, show);
  expect(mock.workspace.setTerminalAlias).toHaveBeenCalledWith("terminal:s1", "Build");
  await expect(
    executeTerminalWindowAction({ ...lease, panelId: "terminal:missing" }, command, show),
  ).rejects.toThrow("staleOwner");
  expect(mock.workspace.setTerminalAlias).toHaveBeenCalledOnce();
  expect(show).not.toHaveBeenCalled();
  expect(mock.ssh.disconnect).not.toHaveBeenCalled();
});
it("refuses another or closed workspace panel before effects", async () => {
  await expect(
    executeTerminalWindowAction(
      { ...lease, panelId: "terminal:another" },
      { operation: "disconnect" },
      vi.fn(),
    ),
  ).rejects.toThrow("staleOwner");
  expect(mock.ssh.disconnect).not.toHaveBeenCalled();
});
it("only records commands when the current main preference opts in", async () => {
  await executeTerminalWindowAction(lease, { operation: "recordCommand", command: "pwd" }, vi.fn());
  expect(mock.record).not.toHaveBeenCalled();
  mock.settings.settings.recordTerminalHistory = true;
  await executeTerminalWindowAction(lease, { operation: "recordCommand", command: "pwd" }, vi.fn());
  expect(mock.record).toHaveBeenCalledWith("host1", "pwd");
});
it("does not allow arbitrary preference keys or unregistered fonts", async () => {
  await expect(
    executeTerminalWindowAction(lease, { operation: "font", font: "arbitrary" }, vi.fn()),
  ).rejects.toThrow("invalid:monoFont");
  expect(mock.settings.update).not.toHaveBeenCalled();
});
