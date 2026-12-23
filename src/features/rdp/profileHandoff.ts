import { useMemo } from "react";
import type { RdpConnectionTarget } from "@/lib/api/rdp";
import type { DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { PanelViewState } from "@/lib/panels/state/viewState";
import { isLoginDraft, type LoginDraft } from "./loginDraft";
import { isRdpDisplay } from "./display";
import { isRdpConnectionOptions } from "./options";

export function useRdpSavedTarget(target: RdpConnectionTarget, draft: LoginDraft) {
  const { hostId, host: savedHost, port: savedPort, username: savedUsername } = target;
  const { host, port, username } = draft;
  return useMemo<DesktopHostTarget | null>(
    () =>
      hostId &&
      host === savedHost &&
      Number(port) === savedPort &&
      username === (savedUsername ?? "")
        ? {
            hostId,
            protocol: "rdp",
            host: savedHost,
            port: savedPort,
            username: savedUsername ?? "",
          }
        : null,
    [hostId, savedHost, savedPort, savedUsername, host, port, username],
  );
}

export function sameProfileTarget(value: unknown, target: DesktopHostTarget): boolean {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<DesktopHostTarget>;
  return (
    Object.keys(candidate).length === 5 &&
    candidate.hostId === target.hostId &&
    candidate.protocol === target.protocol &&
    candidate.host === target.host &&
    candidate.port === target.port &&
    candidate.username === target.username
  );
}

/** A completed profile is transferable only with its exact, complete UI draft.
 * This marker carries no secret or authority to read a saved credential. */
export function readRdpProfileHandoff(
  controller: PanelViewState | null,
  target: RdpConnectionTarget,
): DesktopHostTarget | null {
  if (!controller || !target.hostId) return null;
  const expected: DesktopHostTarget = {
    hostId: target.hostId,
    protocol: "rdp",
    host: target.host,
    port: target.port,
    username: target.username ?? "",
  };
  const marker = controller.read("rdp.profile", (value): value is DesktopHostTarget =>
    sameProfileTarget(value, expected),
  );
  const login = controller.read("rdp.login", isLoginDraft);
  return marker &&
    login?.host === expected.host &&
    Number(login.port) === expected.port &&
    login.username === expected.username &&
    controller.read("rdp.display", isRdpDisplay) !== undefined &&
    controller.read("rdp.options", isRdpConnectionOptions) !== undefined &&
    controller.read("rdp.remember", (value): value is boolean => typeof value === "boolean") !==
      undefined
    ? marker
    : null;
}
