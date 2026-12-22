import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { DesktopHostProfile, DesktopHostTarget } from "@/lib/api/desktopHosts";
import { usePanelViewController } from "@/lib/panels/state/viewState";
import type { RdpDesktopApi } from "./windowServices";
import { sameProfileTarget } from "./profileHandoff";

interface Props {
  api: RdpDesktopApi;
  target: DesktopHostTarget | null;
  enabled: boolean;
  privateReady: boolean;
  recovered: boolean;
  securityEpoch: RefObject<number>;
  securityVersion: number;
  handoff: DesktopHostTarget | null;
  onLoad: (profile: DesktopHostProfile) => void;
  onError: (reason: unknown) => void;
}

/** Hydrate once per saved identity and security epoch in this mounted view. */
export function useRdpSavedProfile({
  api,
  target,
  enabled,
  privateReady,
  recovered,
  securityEpoch,
  securityVersion,
  handoff,
  onLoad,
  onError,
}: Props) {
  const key = useMemo(() => ({ api, target, securityVersion }), [api, target, securityVersion]);
  const currentKey = useRef(key);
  useLayoutEffect(() => {
    currentKey.current = key;
  }, [key]);
  const [initialKey] = useState(key);
  const [completion, setCompletion] = useState<{ key: typeof key; loaded: boolean } | null>(() =>
    target && sameProfileTarget(handoff, target) ? { key, loaded: true } : null,
  );
  const profileLoaded =
    (completion?.key === key && completion.loaded) || (recovered && initialKey === key);
  const controller = usePanelViewController();
  const captured = useRef<DesktopHostTarget | null>(null);
  useLayoutEffect(() => {
    captured.current = profileLoaded ? target : null;
    controller?.changed();
  }, [controller, profileLoaded, target]);
  useLayoutEffect(() => controller?.register("rdp.profile", () => captured.current), [controller]);
  useEffect(() => {
    if (!target || !enabled || profileLoaded) return;
    let alive = true;
    const epoch = securityEpoch.current;
    const current = () => alive && currentKey.current === key && epoch === securityEpoch.current;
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
  return {
    profileReady: privateReady && (!target || profileLoaded || completion?.key === key),
    profileLoaded,
  };
}
