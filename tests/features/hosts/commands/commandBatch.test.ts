import "@/i18n/i18n";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Host } from "@/lib/api/types";
import {
  prepareCommands,
  runCommands,
  validCommand,
  type CommandResult,
  type CommandTarget,
} from "@/features/hosts/commands/commandBatch";
import type { ServerRow } from "@/features/hosts/overview/serverBatch";
import type { CommandOutcome } from "@/lib/api/connections/batch";

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  execute: vi.fn(),
  checkHost: vi.fn(),
}));

vi.mock("@/lib/api/connections/review", () => ({
  createReviewedConnection: (host: Host) => ({
    prepare: () => mocks.prepare(host),
  }),
}));
vi.mock("@/lib/api/connections/batch", () => ({
  executeReviewedCommand: (...args: unknown[]) => mocks.execute(...args),
}));
vi.mock("@/features/hosts/overview/serverBatch", () => ({
  checkHost: (...args: unknown[]) => mocks.checkHost(...args),
}));

function row(id: string): ServerRow {
  const host = {
    id,
    name: `Server ${id}`,
    host: `${id}.example.invalid`,
    port: 22,
    username: "ops",
    protocol: "ssh",
  } as Host;
  return { host, revision: `host-revision-${id}`, sessions: [], busy: null };
}

function success(): CommandOutcome {
  return {
    output: { stdout: "done", stderr: "", truncated: false },
    exitCode: 0,
    signal: null,
    stopped: false,
  };
}

beforeEach(() => {
  mocks.prepare.mockReset();
  mocks.execute.mockReset();
  mocks.checkHost.mockReset();
});

afterEach(() => vi.restoreAllMocks());

it("validates the exact command byte budget and rejects hidden control characters", () => {
  expect(validCommand("\tprintf '你好'\nid\n")).toBe(true);
  expect(validCommand("x".repeat(65536))).toBe(true);
  for (const command of [" ", "x\0y", "x\r\ny", "\u202ea", "\ud800", "界".repeat(22000)]) {
    expect(validCommand(command)).toBe(false);
  }
});

it("prepares and rechecks every selected host independently", async () => {
  mocks.prepare.mockImplementation(async (host: Host) => ({
    review: { hostId: host.id, revision: `review-${host.id}` },
    jumpHosts: [],
  }));

  const rows = [row("a"), row("b"), row("c")];
  const targets = await prepareCommands(rows, new AbortController().signal);

  expect(mocks.prepare.mock.calls.map(([host]) => host.id)).toEqual(["a", "b", "c"]);
  expect(mocks.checkHost).toHaveBeenCalledTimes(6);
  expect(targets.map((target) => "review" in target && target.review.hostId)).toEqual([
    "a",
    "b",
    "c",
  ]);
});

it("keeps a stale or mismatched review isolated to its host", async () => {
  mocks.prepare.mockImplementation(async (host: Host) => ({
    review: { hostId: host.id === "b" ? "replacement" : host.id, revision: "review" },
    jumpHosts: [],
  }));

  const targets = await prepareCommands([row("a"), row("b")], new AbortController().signal);

  expect(targets[0]).toHaveProperty("review.hostId", "a");
  expect(targets[1]).toHaveProperty("error");
});

it("limits execution concurrency to four and publishes each result under its host", async () => {
  let active = 0;
  let maximum = 0;
  mocks.execute.mockImplementation(async () => {
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 0));
    active -= 1;
    return success();
  });
  const rows = ["a", "b", "c", "d", "e", "f"].map(row);
  const targets: CommandTarget[] = rows.map((item) => ({
    row: item,
    review: { hostId: item.host.id, revision: `review-${item.host.id}` },
    jumpHosts: [],
  }));
  const results = new Map<string, CommandResult>();

  await runCommands(targets, "hostname", new AbortController().signal, (key, result) => {
    results.set(key, result);
  });

  expect(maximum).toBe(4);
  expect([...results.keys()].sort()).toEqual(rows.map((item) => item.revision).sort());
  expect([...results.values()].every((result) => result.state === "success")).toBe(true);
});

it("stops active hosts and marks queued hosts stopped when cancelled", async () => {
  let started!: () => void;
  const fourStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  let calls = 0;
  mocks.execute.mockImplementation((_review, _command, signal: AbortSignal) => {
    calls += 1;
    if (calls === 4) started();
    return new Promise<CommandOutcome>((resolve) => {
      signal.addEventListener("abort", () => resolve({ ...success(), stopped: true }), {
        once: true,
      });
    });
  });
  const rows = ["a", "b", "c", "d", "e", "f"].map(row);
  const targets: CommandTarget[] = rows.map((item) => ({
    row: item,
    review: { hostId: item.host.id, revision: `review-${item.host.id}` },
    jumpHosts: [],
  }));
  const controller = new AbortController();
  const results = new Map<string, CommandResult>();
  const running = runCommands(targets, "sleep 1", controller.signal, (key, result) => {
    results.set(key, result);
  });

  await fourStarted;
  controller.abort();
  await running;

  expect(calls).toBe(4);
  expect(results.size).toBe(6);
  expect([...results.values()].every((result) => result.state === "stopped")).toBe(true);
});
