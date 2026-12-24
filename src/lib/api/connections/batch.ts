import { Channel } from "@tauri-apps/api/core";
import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";
import type { ConnectionReview } from "./review";

export interface CommandOutput {
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export interface CommandOutcome {
  output: CommandOutput;
  exitCode: number | null;
  signal: string | null;
  stopped: boolean;
}

export async function executeReviewedCommand(
  review: ConnectionReview,
  command: string,
  signal: AbortSignal,
  publish: (output: CommandOutput) => void,
  stopFailed: (error: unknown, retry: () => void) => void,
) {
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const output = new Channel<CommandOutput>(publish);
  let settled = false;
  const stop = () => {
    if (settled) return;
    void invoke<void>("ssh_batch_stop", { id }).catch((error) => {
      if (!settled) stopFailed(error, stop);
    });
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await invoke<CommandOutcome>("ssh_batch_execute", { id, review, command, output });
  } finally {
    settled = true;
    signal.removeEventListener("abort", stop);
    // The final reply includes both streams. Late channel packets must never
    // replace it or leak into another attempt.
    output.onmessage = () => {};
  }
}
