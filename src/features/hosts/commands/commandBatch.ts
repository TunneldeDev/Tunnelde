import { executeReviewedCommand, type CommandOutput } from "@/lib/api/connections/batch";
import { createReviewedConnection, type ConnectionReview } from "@/lib/api/connections/review";
import { translateError } from "@/lib/api/errors";
import type { Host } from "@/lib/api/types";
import { checkHost, type ServerRow } from "../overview/serverBatch";

export const maxHosts = 64;

export function validCommand(command: string) {
  return (
    !!command.trim() &&
    new TextEncoder().encode(command).length <= 64 * 1024 &&
    !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(command.replaceAll(/[\n\t]/g, ""))
  );
}

export type CommandTarget =
  | { row: ServerRow; review: ConnectionReview; jumpHosts: Host[] }
  | { row: ServerRow; error: string };

export interface CommandResult {
  state: "running" | "stopped" | "failed" | "success";
  reason?: string;
  output?: CommandOutput;
  exitCode?: number | null;
  signal?: string | null;
  retryStop?: () => void;
}

async function workers<T>(items: readonly T[], visit: (item: T) => Promise<void>) {
  let next = 0;
  async function work() {
    while (next < items.length) await visit(items[next++]!);
  }
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, work));
}

export async function prepareCommands(rows: readonly ServerRow[], signal: AbortSignal) {
  const targets = new Map<string, CommandTarget>();
  await workers(rows, async (row) => {
    if (signal.aborted) return;
    try {
      checkHost(row);
      const { review, jumpHosts } = await createReviewedConnection(row.host).prepare();
      checkHost(row);
      if (review.hostId !== row.host.id) throw new Error("ssh.connectionChanged");
      targets.set(row.revision, { row, review, jumpHosts });
    } catch (error) {
      targets.set(row.revision, { row, error: translateError(error) });
    }
  });
  return signal.aborted ? [] : rows.map((row) => targets.get(row.revision)!);
}

export async function runCommands(
  targets: readonly CommandTarget[],
  command: string,
  signal: AbortSignal,
  publish: (key: string, result: CommandResult) => void,
) {
  await workers(targets, async (target) => {
    const { row } = target;
    const update = (result: CommandResult) => publish(row.revision, result);
    if ("error" in target) return update({ state: "failed", reason: target.error });
    if (signal.aborted) return update({ state: "stopped" });
    let output: CommandOutput | undefined;
    let reason: string | undefined;
    let retryStop: (() => void) | undefined;
    let settled = false;
    const progress = () => {
      if (!settled) update({ state: "running", output, reason, retryStop });
    };
    try {
      checkHost(row);
      progress();
      const result = await executeReviewedCommand(
        target.review,
        command,
        signal,
        (snapshot) => {
          output = snapshot;
          progress();
        },
        (error, retry) => {
          reason = translateError(error);
          retryStop = () => {
            reason = undefined;
            retryStop = undefined;
            progress();
            retry();
          };
          progress();
        },
      );
      // A stop request racing a real completion cannot undo that completion.
      const success = result.exitCode === 0 && !result.signal;
      update({ ...result, state: result.stopped ? "stopped" : success ? "success" : "failed" });
    } catch (error) {
      update({ state: "failed", output, reason: translateError(error) });
    } finally {
      settled = true;
    }
  });
}
