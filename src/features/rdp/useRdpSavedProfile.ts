import { useEffect, useMemo, useState, type RefObject } from "react";
import type { DesktopHostProfile, DesktopHostTarget } from "@/lib/api/desktopHosts";
import type { RdpDesktopApi } from "./windowServices";

interface Props {
  api: RdpDesktopApi;
  target: DesktopHostTarget | null;
  enabled: boolean;
  securityEpoch: RefObject<number>;
  securityVersion: number;
  onLoad: (profile: DesktopHostProfile) => void;
  onError: (reason: unknown) => void;
}

/** Hydrate once per saved identity and security epoch in this mounted view. */
export function useRdpSavedProfile({
  api,
  target,
  enabled,
  securityEpoch,
  securityVersion,
  onLoad,
  onError,
}: Props) {
  const key = useMemo(() => ({ api, target, securityVersion }), [api, target, securityVersion]);
  const [completion, setCompletion] = useState<{ key: typeof key; loaded: boolean } | null>(null);
  const profileLoaded = completion?.key === key && completion.loaded;
  useEffect(() => {
    if (!target || !enabled || profileLoaded) return;
    let alive = true;
    const epoch = securityEpoch.current;
    const current = () => alive && epoch === securityEpoch.current;
    void api
      .profile({ action: "load", target })
      .then((profile) => {
        if (!current()) return;
        onLoad(profile);
        setCompletion({ key, loaded: true });
      })
      .catch((reason) => {
        if (!current()) return;
        onError(reason);
        setCompletion({ key, loaded: false });
      });
    return () => {
      alive = false;
    };
  }, [api, target, enabled, profileLoaded, key, securityEpoch, onLoad, onError]);
  return { profileReady: !target || completion?.key === key, profileLoaded };
}
