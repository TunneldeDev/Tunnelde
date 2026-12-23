import { useId, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { DesktopLoginForm, type HostLogin } from "./DesktopLoginForm";
import { RdpSettingsButton } from "@/features/rdp/RdpToolbar";
import { RdpAdvancedSettingsDialog } from "@/features/rdp/RdpAdvancedSettings";
import { normalizeRdpOptions } from "@/features/rdp/options";
import {
  desktopHostProfile,
  type DesktopHostTarget,
  type DesktopHostOptions,
} from "@/lib/api/desktopHosts";
import type { Host } from "@/lib/api/types";
import { notifyError } from "@/lib/api/errors";
import { bindDesktopLogin } from "@/lib/session/connections/desktopLogin";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
import { useSecurity } from "@/features/security/api";
import {
  usePanelStaged,
  usePanelInteraction,
  type PanelInteractionRelease,
} from "@/lib/panels/state/interaction";

// The host page owns edits until Connect. Only the session panel probes or authenticates.
export function useDesktopHostLogin(
  host: Host,
  revision: string,
  active: boolean,
  connect: () => void,
): HostLogin | undefined {
  const id = useId();
  const staged = usePanelStaged();
  const locked = useSecurity((s) => s.status?.locked);
  const enabled = active && !locked && !staged;
  const protocol = host.protocol;
  const hostId = host.source ? undefined : host.id;
  const address = host.host,
    port = host.port,
    username = host.username;
  const target = useMemo<DesktopHostTarget | null>(
    () =>
      hostId && (protocol === "rdp" || protocol === "vnc")
        ? { hostId, protocol, host: address, port, username }
        : null,
    [hostId, protocol, address, port, username],
  );
  const [draft, setDraft] = useState({ host: address, port: String(port), username, domain: "" });
  const [options, setOptions] = useState<DesktopHostOptions>({ domain: "", display: "window" });
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loaded, setLoaded] = useState(!target);
  const [edited, setEdited] = useState(false);
  const acquire = usePanelInteraction();
  const [dialog, setDialog] = useState<PanelInteractionRelease | null>(null);
  const [opening, setOpening] = useState(false);
  const openSettings = async () => {
    if (opening || dialog || !enabled) return;
    setOpening(true);
    try {
      const release = await acquire();
      setDialog(() => release);
    } catch (reason) {
      void notifyError(reason, { domain: "rdp", operation: "openSettings" });
    } finally {
      setOpening(false);
    }
  };
  const closeSettings = () => {
    setDialog(null);
    void dialog?.().catch((reason) =>
      notifyError(reason, { domain: "rdp", operation: "closeSettings" }),
    );
  };
  useBackgroundGuard(!!password || !!dialog);
  useEffect(() => {
    if (!enabled || !target || loaded) return;
    let live = true;
    void desktopHostProfile({ action: "inspect", target })
      .then((profile) => {
        if (!live) return;
        setOptions(profile.options);
        setDraft((current) => ({ ...current, domain: profile.options.domain }));
        setRemember(!!profile.remembered);
        setSaved(!!profile.remembered);
      })
      .catch((reason) => {
        if (live) void notifyError(reason, { domain: target.protocol, operation: "loadProfile" });
      })
      .finally(() => {
        if (live) setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [enabled, loaded, target]);
  const exact =
    target && draft.host === address && Number(draft.port) === port && draft.username === username
      ? target
      : null;
  useLayoutEffect(() => {
    if (enabled && edited)
      return bindDesktopLogin(revision, {
        draft,
        password,
        reuseSaved: !!exact && saved,
        remember: !!exact && remember,
        options,
      });
  }, [enabled, revision, edited, draft, password, remember, options, exact, saved]);

  if (protocol !== "rdp" && protocol !== "vnc") return;
  function clearIdentity() {
    setEdited(true);
    setSaved(false);
    setPassword("");
  }
  return {
    id,
    disabled: !enabled,
    fields: (
      <DesktopLoginForm
        hostFormId={id}
        endpointLocked={!loaded || !enabled}
        protocol={protocol}
        sessionId={id}
        draft={draft}
        setDraft={(next) => {
          clearIdentity();
          setDraft(next);
        }}
        onDomainChange={(domain) => {
          clearIdentity();
          setDraft((current) => ({ ...current, domain }));
        }}
        password={password}
        setPassword={(value) => {
          setEdited(true);
          setSaved(false);
          setPassword(value);
        }}
        savedPassword={!!exact && saved && remember}
        savedTarget={exact}
        remember={remember}
        setRemember={(value) => {
          setEdited(true);
          setRemember(value);
        }}
        pending={false}
        ready={enabled}
        profileReady={loaded}
        onConnect={(event) => {
          event.preventDefault();
          if (enabled) connect();
        }}
      />
    ),
    settings: protocol === "rdp" && (
      <>
        <RdpSettingsButton
          disabled={!loaded || !enabled || opening}
          onClick={() => void openSettings()}
        />
        <RdpAdvancedSettingsDialog
          open={!!dialog && enabled}
          value={normalizeRdpOptions(options)}
          display={options.display}
          connected={false}
          onClose={closeSettings}
          onSave={async (next, display) => {
            const value = { ...next, display, domain: draft.domain };
            try {
              if (exact)
                await desktopHostProfile({ action: "save", target: exact, options: value });
              else setEdited(true);
              setOptions(value);
              return true;
            } catch (reason) {
              void notifyError(reason, { domain: "rdp", operation: "saveProfile" });
              return false;
            }
          }}
        />
      </>
    ),
  };
}
