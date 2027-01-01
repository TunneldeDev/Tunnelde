import { isIpcError } from "@/lib/api/types";
import type { ForwardInfo } from "../model/contract";

export function forwardingNeedsConnectionPrompt(cause: unknown): boolean {
  const message = isIpcError(cause) ? cause.message : String(cause);
  return /ssh\.(passwordRequired|passphraseRequired|authFailed|authenticationFailed|hostKeyUntrusted|hostKeyChanged|keyPassphraseRequired|keyAuthFailed|keyLoad|agentUnavailable)/.test(
    message,
  );
}

export function forwardingCanStart(rule: ForwardInfo, active: boolean): boolean {
  return (
    !active &&
    rule.automationStatus?.phase !== "starting" &&
    rule.automationStatus?.phase !== "retrying"
  );
}
