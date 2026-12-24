import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api/ipc";
import { shellSuggestionHistory } from "@/lib/api/connections/history";
import { sessionSuggestionHistory } from "@/features/terminal/runtime/terminalSuggestionHistory";

vi.mock("@/lib/api/connections/history", () => ({ shellSuggestionHistory: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

it("merges saved host and remote history while keeping the remote cache within one terminal", async () => {
  const local = vi.spyOn(api, "historyList").mockResolvedValue([
    { id: 1, hostId: "host", command: "git status", executedAt: 1 },
  ]);
  vi.mocked(shellSuggestionHistory).mockResolvedValue([
    "git status", "git checkout work", " hidden", "echo \x1b[2J", "echo x\ny",
  ]);
  const history = sessionSuggestionHistory("session");
  await expect(history.read("host")).resolves.toEqual(["git status", "git checkout work"]);
  local.mockResolvedValue([]);
  await expect(history.read("host")).resolves.toEqual(["git status", "git checkout work"]);
  expect(shellSuggestionHistory).toHaveBeenCalledOnce();
  expect(shellSuggestionHistory).toHaveBeenCalledWith("session");
  await sessionSuggestionHistory("other-session").read("host");
  expect(shellSuggestionHistory).toHaveBeenLastCalledWith("other-session");
});

it("retains local suggestions if the server rejects the optional history read", async () => {
  vi.spyOn(api, "historyList").mockResolvedValue([
    { id: 1, hostId: "host", command: "pwd", executedAt: 1 },
  ]);
  vi.mocked(shellSuggestionHistory).mockRejectedValue(new Error("unsupported server"));
  await expect(sessionSuggestionHistory("session").read("host")).resolves.toEqual(["pwd"]);
});

it("keeps remote history available when application history is disabled or unavailable", async () => {
  vi.spyOn(api, "historyList").mockRejectedValue(new Error("application history unavailable"));
  vi.mocked(shellSuggestionHistory).mockResolvedValue(["git log"]);
  await expect(sessionSuggestionHistory("session").read("host")).resolves.toEqual(["git log"]);
});

it("retains recent shell commands even when application history fills the entire limit", async () => {
  vi.spyOn(api, "historyList").mockResolvedValue(
    Array.from({ length: 100 }, (_, id) => ({
      id, hostId: "host", command: "git show " + id, executedAt: 100 - id,
    })),
  );
  vi.mocked(shellSuggestionHistory).mockResolvedValue(["git show 0", "git log --oneline"]);
  const commands = await sessionSuggestionHistory("session").read("host");
  expect(commands).toHaveLength(100);
  expect(commands[0]).toBe("git show 0");
  expect(commands).toContain("git log --oneline");
  expect(new Set(commands).size).toBe(commands.length);
});
