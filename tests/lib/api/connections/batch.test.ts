import type { Channel } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import {
  executeReviewedCommand,
  type CommandOutcome,
  type CommandOutput,
} from "@/lib/api/connections/batch";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/diagnosticInvoke", () => ({ diagnosticInvoke: invoke }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    constructor(public onmessage: (message: unknown) => void) {}
  },
}));

beforeEach(() => {
  invoke.mockReset();
});

it("scopes stop to the running request and ignores channel messages after its final reply", async () => {
  const controller = new AbortController();
  const publish = vi.fn();
  const stopFailed = vi.fn();
  let finish!: (outcome: CommandOutcome) => void;
  let output!: Channel<CommandOutput>;
  let id!: string;
  invoke.mockImplementation((command, args) => {
    if (command === "ssh_batch_execute") {
      output = args.output;
      id = args.id;
      return new Promise<CommandOutcome>((resolve) => {
        finish = resolve;
      });
    }
    return Promise.resolve();
  });
  const running = executeReviewedCommand(
    { hostId: "a", revision: "review" },
    "hostname",
    controller.signal,
    publish,
    stopFailed,
  );
  const snapshot = { stdout: "host a", stderr: "", truncated: false };
  output.onmessage(snapshot);
  expect(publish).toHaveBeenCalledExactlyOnceWith(snapshot);

  controller.abort();
  expect(invoke).toHaveBeenCalledWith("ssh_batch_stop", { id });
  const final = { output: snapshot, exitCode: 0, signal: null, stopped: false };
  finish(final);
  await expect(running).resolves.toEqual(final);

  output.onmessage({ ...snapshot, stdout: "late packet" });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(stopFailed).not.toHaveBeenCalled();
});

it("never starts an already cancelled command", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(
    executeReviewedCommand(
      { hostId: "a", revision: "review" },
      "hostname",
      controller.signal,
      vi.fn(),
      vi.fn(),
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(invoke).not.toHaveBeenCalled();
});

it("allows retrying a failed stop and retires that retry when execution finishes", async () => {
  const controller = new AbortController();
  const stopFailed = vi.fn();
  const failure = new Error("stop unavailable");
  let stops = 0;
  let finish!: (outcome: CommandOutcome) => void;
  invoke.mockImplementation((command) => {
    if (command === "ssh_batch_stop") {
      stops += 1;
      return stops === 1 ? Promise.reject(failure) : Promise.resolve();
    }
    return new Promise<CommandOutcome>((resolve) => {
      finish = resolve;
    });
  });
  const running = executeReviewedCommand(
    { hostId: "a", revision: "review" },
    "hostname",
    controller.signal,
    vi.fn(),
    stopFailed,
  );
  controller.abort();
  await vi.waitFor(() =>
    expect(stopFailed).toHaveBeenCalledExactlyOnceWith(failure, expect.any(Function)),
  );
  const retry = stopFailed.mock.calls[0]![1] as () => void;
  retry();
  expect(stops).toBe(2);
  finish({
    output: { stdout: "completed", stderr: "", truncated: false },
    exitCode: 0,
    signal: null,
    stopped: false,
  });
  await expect(running).resolves.toHaveProperty("exitCode", 0);
  retry();
  expect(stops).toBe(2);
});
