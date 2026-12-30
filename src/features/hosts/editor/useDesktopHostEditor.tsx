import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { SwitchRow } from "@/components/ui/form/Switch";
import { RdpAdvancedSettings } from "@/features/rdp/RdpAdvancedSettings";
import { DEFAULT_RDP_OPTIONS, normalizeRdpOptions } from "@/features/rdp/options";
import {
  desktopHostProfile,
  type DesktopHostOptions,
  type DesktopHostTarget,
} from "@/lib/api/desktopHosts";
import { captureError } from "@/lib/api/errors";
import type { Host } from "@/lib/api/types";
import type { HostFormState } from "./model";
import "@/features/rdp/rdp.css";

function savedTarget(host: Host | null): DesktopHostTarget | undefined {
  if (!host || host.source || (host.protocol !== "rdp" && host.protocol !== "vnc")) return;
  const { id, protocol, host: address, port, username } = host;
  return { hostId: id, protocol, host: address, port, username };
}

const defaults: DesktopHostOptions = { domain: "", display: "window", ...DEFAULT_RDP_OPTIONS };

export function useDesktopHostEditor(
  host: Host | null,
  form: HostFormState,
  prefix: string,
  section?: "rdp" | "route",
) {
  const { t } = useTranslation();
  const [target, setTarget] = useState(() => savedTarget(host));
  const [previous, setPrevious] = useState<{
    target: DesktopHostTarget;
    options: DesktopHostOptions;
  }>();
  const [remembered, setRemembered] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [rdp, setRdp] = useState(defaults);
  const [fit, setFit] = useState(true);

  useEffect(() => {
    if (!target) return;
    let active = true;
    void desktopHostProfile({ action: "inspect", target })
      .then(({ options, remembered }) => {
        if (!active) return;
        setPrevious({ target, options });
        setRemembered(!!remembered);
        if (target.protocol === "rdp") setRdp({ ...options, ...normalizeRdpOptions(options) });
        else setFit(options.fit ?? true);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            captureError(cause, { domain: "hosts", operation: "inspectDesktop" }).userMessage,
          );
      });
    return () => {
      active = false;
    };
  }, [target, attempt]);

  const protocol = form.protocol;
  const options: DesktopHostOptions | undefined =
    protocol === "rdp"
      ? { ...rdp, domain: rdp.domain === previous?.options.domain ? rdp.domain : rdp.domain.trim() }
      : protocol === "vnc"
        ? { domain: "", display: "window", fit }
        : undefined;
  const ready = protocol !== target?.protocol || !!previous;
  const advanced = useRef<HTMLDetailsElement>(null);
  const focusAdvanced = useRef(section === "rdp");
  useLayoutEffect(() => {
    const details = advanced.current;
    if (!focusAdvanced.current || !details) return;
    focusAdvanced.current = false;
    details.open = true;
    details.querySelector("summary")?.focus({ preventScroll: true });
    details.scrollIntoView?.({ block: "start" });
  }, [ready, protocol]);
  const changedIdentity =
    !!previous &&
    remembered &&
    protocol === previous.target.protocol &&
    (form.host.trim() !== previous.target.host ||
      Number(form.port) !== previous.target.port ||
      form.username.trim() !== previous.target.username ||
      (protocol === "rdp" && options?.domain !== previous.options.domain));
  const domain = protocol === "rdp" && ready && (
    <Field label={t("rdp.domain")} htmlFor={prefix + "host-domain"} className="grow">
      <Input
        id={prefix + "host-domain"}
        value={rdp.domain}
        autoComplete="organization"
        spellCheck={false}
        maxLength={255}
        onChange={(event) => setRdp({ ...rdp, domain: event.target.value })}
      />
    </Field>
  );

  const settings = !ready ? (
    error ? (
      <div className="host-form__notice is-error" role="alert">
        <span>{error}</span>
        <Button
          size="sm"
          onClick={() => {
            setError("");
            setAttempt((value) => value + 1);
          }}
        >
          {t("common.retry")}
        </Button>
      </div>
    ) : (
      <p role="status" className="td-field__hint">
        {t("common.loading")}
      </p>
    )
  ) : protocol === "rdp" ? (
    <details ref={advanced} className="host-form__advanced">
      <summary data-tour="rdp-display">{t("rdp.advancedSettings")}</summary>
      <RdpAdvancedSettings
        value={normalizeRdpOptions(rdp)}
        onChange={(value) => setRdp({ ...rdp, ...value })}
        display={rdp.display}
        onDisplayChange={(display) => setRdp({ ...rdp, display })}
      />
      <Button size="sm" variant="ghost" onClick={() => setRdp({ ...defaults, domain: rdp.domain })}>
        {t("rdp.restoreDefaults")}
      </Button>
    </details>
  ) : protocol === "vnc" ? (
    <SwitchRow label={t("vnc.fit")} checked={fit} onChange={setFit} />
  ) : null;

  return {
    ready,
    dirty:
      protocol === "rdp"
        ? JSON.stringify(rdp) !==
          JSON.stringify(
            previous?.target.protocol === "rdp"
              ? { ...previous.options, ...normalizeRdpOptions(previous.options) }
              : defaults,
          )
        : protocol === "vnc" && fit !== (previous?.options.fit ?? true),
    domain,
    settings,
    changedIdentity,
    savedPassword: remembered && previous?.target.protocol === protocol && !changedIdentity,
    edit: options ? { previous, options } : undefined,
    // Host and options commit before the vault operation. Retry against that new snapshot.
    committed(saved: Host) {
      setTarget(undefined);
      const target = savedTarget(saved);
      setPrevious(target && options ? { target, options } : undefined);
      if (changedIdentity || previous?.target.protocol !== protocol) setRemembered(false);
    },
  };
}
