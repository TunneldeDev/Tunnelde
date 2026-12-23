import { useCallback, useRef, type RefObject } from "react";
import type { DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { RdpDesktopApi } from "./windowServices";

interface Identity {
  api: RdpDesktopApi;
  target: DesktopHostTarget | null;
  securityVersion: number;
}

/** Authorize only the first hydrated credential. User actions permanently retire this permission. */
export function useRdpAutoConnect(
  identity: Identity,
  domain: string,
  restored: boolean,
  securityEpoch: RefObject<number>,
) {
  const { api, target, securityVersion } = identity;
  const permission = useRef<{
    hydrated: boolean;
    retired: boolean;
    origin: Identity;
    initial?: Identity & { domain: string };
  }>({ hydrated: false, retired: restored, origin: identity });
  const acceptProfile = useCallback(
    (domain: string, hasPassword: boolean, submitted = false) => {
      const state = permission.current;
      if (state.hydrated) return;
      state.hydrated = true;
      if (hasPassword && (target || submitted))
        state.initial = { api, target, securityVersion, domain };
    },
    [api, target, securityVersion],
  );
  const cancel = useCallback(() => {
    permission.current.retired = true;
  }, []);
  const consume = useCallback(() => {
    const { initial, retired, origin } = permission.current;
    if (
      retired ||
      !initial ||
      origin.api !== api ||
      origin.target !== target ||
      origin.securityVersion !== securityVersion ||
      origin.securityVersion !== securityEpoch.current ||
      initial.api !== api ||
      initial.target !== target ||
      initial.securityVersion !== securityVersion ||
      initial.domain !== domain
    )
      return false;
    permission.current.retired = true;
    return true;
  }, [api, target, securityVersion, domain, securityEpoch]);
  return { acceptProfile, cancel, consume };
}
