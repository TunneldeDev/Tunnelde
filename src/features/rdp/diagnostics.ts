import { notifyError } from "@/lib/api/errors";
import { isIpcError } from "@/lib/api/types";
import type { RdpSessionSnapshot } from "@/lib/api/rdp";
import type { RdpDesktopApi } from "./windowServices";

/** A successful read or write ends the outage. Repeated polls share one notification. */
export function createRdpFaultReporter(operation: "connection" | "input" | "frame") {
  let active = false;
  return {
    failed(error: unknown) {
      if (active) return;
      active = true;
      void notifyError(error, { domain: "rdp", operation });
    },
    recovered() {
      active = false;
    },
  };
}

/** A queued frame or input can race the native session event, especially in
 * detached windows. Let the owning page present the latest session state. */
export async function reconcileSurfaceFailure(
  error: unknown,
  api: RdpDesktopApi,
  sessionId: string,
  generation: number,
  inputEpoch: number,
  current: () => boolean,
  onSnapshot?: (value: RdpSessionSnapshot) => void,
) {
  if (!current()) return true;
  if (
    !onSnapshot ||
    !isIpcError(error) ||
    error.message !== "rdp.frameUnavailable" ||
    (error.code !== "validation" && error.code !== "notFound")
  )
    return false;
  try {
    const snapshot = await api.session(sessionId);
    if (!current()) return true;
    if (
      snapshot &&
      snapshot.sessionId === sessionId &&
      snapshot.generation >= generation &&
      (snapshot.status !== "connected" ||
        snapshot.generation !== generation ||
        snapshot.inputEpoch !== inputEpoch)
    ) {
      onSnapshot(snapshot);
      return true;
    }
  } catch {
    // A failed refresh doesn't establish recovery. Report the original error.
  }
  return !current();
}
