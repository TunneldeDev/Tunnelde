import { useCallback, useState } from "react";
import type { DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { RdpDesktopApi } from "./windowServices";

interface Identity {
  api: RdpDesktopApi;
  target: DesktopHostTarget | null;
  securityVersion: number;
}

/** Only a successful credential read/write can confirm availability. Never stores a secret. */
export function useRdpSavedPassword(identity: Identity, domain: string, remember: boolean) {
  const { api, target, securityVersion } = identity;
  const [confirmed, setConfirmed] = useState<
    (Identity & { domain: string; available: boolean }) | null
  >(null);
  const confirm = useCallback(
    (domain: string, available: boolean) => {
      setConfirmed(target ? { api, target, securityVersion, domain, available } : null);
    },
    [api, target, securityVersion],
  );
  const invalidate = useCallback(() => setConfirmed(null), []);
  const matches = !!(
    remember &&
    target &&
    confirmed &&
    confirmed.api === api &&
    confirmed.target === target &&
    confirmed.domain === domain &&
    confirmed.securityVersion === securityVersion
  );
  return {
    available: matches && confirmed?.available === true,
    missing: matches && confirmed?.available === false,
    confirm,
    invalidate,
  };
}
