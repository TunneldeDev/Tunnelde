import { AlertTriangle, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { SwitchRow } from "@/components/ui/form/Switch";
import { Select } from "@/components/ui/form/Select";
import { Dialog } from "@/components/ui/overlay/Dialog";
import {
  connectionClient,
  launchConnection,
  type ConnectionClient,
  type ExternalConnection,
  type ExternalMethod,
} from "@/lib/api/connections/clients";
import { translateError } from "@/lib/api/errors";
import { useBackgroundGuard } from "@/lib/session/workspace/viewState";
import { hostSubtitle } from "@/lib/text/format";
import { useHosts } from "@/store/hosts/hosts";
import { useDialogs } from "@/store/ui/dialogs";
import { toast } from "@/store/ui/toasts";
import { useWorkspace } from "@/store/workspace";
import { defaultPorts, validHost, validPort } from "./validation";
import "./methods.css";

type Method = ExternalMethod;
const methods: Method[] = ["ssh", "vnc", "telnet", "rdp", "serial"];

function MethodPicker({
  value,
  onChange,
  disabled,
}: {
  value: Method;
  onChange: (value: Method) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="radiogroup"
      aria-label={t("connectionMethods.title")}
      className="connection-methods__choices"
    >
      {methods.map((method, index) => (
        <Button
          key={method}
          role="radio"
          aria-checked={value === method}
          tabIndex={value === method ? 0 : -1}
          autoFocus={index === 0}
          disabled={disabled}
          onClick={() => onChange(method)}
          onKeyDown={(event) => {
            const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
            if (!forward && event.key !== "ArrowLeft" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const next = (index + (forward ? 1 : -1) + methods.length) % methods.length;
            event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
            onChange(methods[next]!);
          }}
        >
          {method === "serial" ? t("connectionMethods.serial") : method.toUpperCase()}
        </Button>
      ))}
    </div>
  );
}

export function ConnectionMethodsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const hosts = useHosts((state) => state.hosts).filter((h) => (h.protocol ?? "ssh") === "ssh");
  const id = useId();
  const [method, setMethod] = useState<Method>("ssh");
  const [externalSsh, setExternalSsh] = useState(false);
  const [externalRdp, setExternalRdp] = useState(false);
  const [externalVnc, setExternalVnc] = useState(false);
  const internal = method === "ssh" && !externalSsh;
  const embeddedRdp = method === "rdp" && !externalRdp;
  const embeddedVnc = method === "vnc" && !externalVnc;
  const local = internal || embeddedRdp || embeddedVnc;
  const [hostId, setHostId] = useState("");
  const [host, setHost] = useState("");
  const [ports, setPorts] = useState(defaultPorts);
  const [device, setDevice] = useState("");
  const [rate, setRate] = useState("115200");
  const [client, setClient] = useState<ConnectionClient | null>(null);
  const [discoveryError, setDiscoveryError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState<"host" | "port" | null>(null);
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useBackgroundGuard(true);

  useEffect(() => {
    if (local) return;
    let active = true;
    void connectionClient(method).then(
      (result) => {
        if (active) setClient(result);
      },
      (reason: unknown) => {
        if (active) setDiscoveryError(translateError(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [local, method, refresh]);

  const clearError = () => {
    setError("");
    setInvalid(null);
  };
  const resetClient = () => {
    clearError();
    setClient(null);
    setDiscoveryError("");
    setDevice("");
  };
  const sshHost = hosts.find((item) => item.id === hostId);
  const loading = !local && !client && !discoveryError;
  const canStart =
    local ||
    (client?.installed &&
      (method !== "serial" ||
        (client.devices.includes(device) && client.rates.includes(Number(rate)))));

  const submit = async () => {
    if (pending || !canStart) return;
    if (internal) {
      if (sshHost) useDialogs.getState().openConnect(sshHost);
      else useDialogs.getState().openHost();
      return;
    }
    let request: ExternalConnection;
    if (method === "serial") {
      request = { method, device, baud: Number(rate) };
    } else {
      const port = ports[method];
      const field = !validHost(host.trim()) ? "host" : !validPort(port) ? "port" : null;
      if (field) {
        setInvalid(field);
        setError(
          field === "host"
            ? t("connectionMethods.invalidHost")
            : t("connectionMethods.invalidPort"),
        );
        form.current?.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus();
        return;
      }
      if (method === "rdp" && embeddedRdp) {
        clearError();
        useWorkspace.getState().openRemoteDesktop({ host: host.trim(), port: Number(port) });
        onClose();
        return;
      }
      if (embeddedVnc) {
        clearError();
        useWorkspace.getState().openVncDesktop({ host: host.trim(), port: Number(port) });
        onClose();
        return;
      }
      request = { method, host: host.trim(), port: Number(port) };
    }
    if (!client) return;
    clearError();
    setPending(true);
    try {
      await launchConnection(request);
      // Another dialog may have replaced this owner during native startup.
      if (!form.current) return;
      toast(t("connectionMethods.launched", { client: client.name }));
      onClose();
    } catch (reason) {
      setError(translateError(reason));
    } finally {
      setPending(false);
    }
  };

  const problem =
    discoveryError ||
    error ||
    (client && !client.installed
      ? t(client.selected ? "connectionMethods.invalidExecutable" : "connectionMethods.missing")
      : "");
  return (
    <Dialog
      open
      title={t("connectionMethods.title")}
      closeLabel={t("common.close")}
      width={492}
      className="connection-methods"
      dismissible={!pending}
      onClose={onClose}
      footer={
        <>
          {!local && (
            <Button
              className="connection-methods__refresh"
              leading={<RefreshCw size={13} />}
              disabled={loading || pending}
              onClick={() => {
                resetClient();
                setRefresh((n) => n + 1);
              }}
            >
              {t("common.refresh")}
            </Button>
          )}
          <Button variant="ghost" disabled={pending} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" type="submit" form={id} disabled={pending || !canStart}>
            {internal
              ? sshHost
                ? t("connect.connect")
                : t("welcome.newHost")
              : embeddedRdp
                ? t("rdp.open")
                : embeddedVnc
                  ? t("connect.connect")
                  : pending
                    ? t("connectionMethods.opening")
                    : t("connectionMethods.launch")}
          </Button>
        </>
      }
    >
      <form
        id={id}
        ref={form}
        aria-busy={pending || loading}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <MethodPicker
          value={method}
          disabled={pending}
          onChange={(next) => {
            if (method === next) return;
            resetClient();
            setMethod(next);
          }}
        />
        {method === "ssh" && (
          <SwitchRow
            label={t("connectionClients.externalSsh")}
            checked={externalSsh}
            disabled={pending}
            onChange={(value) => {
              resetClient();
              setExternalSsh(value);
            }}
          />
        )}
        {method === "vnc" && (
          <SwitchRow
            label={t("connectionClients.externalVnc")}
            checked={externalVnc}
            disabled={pending}
            onChange={(value) => {
              resetClient();
              setExternalVnc(value);
            }}
          />
        )}
        {method === "rdp" && (
          <SwitchRow
            label={t("connectionClients.externalRdp")}
            checked={externalRdp}
            disabled={pending}
            onChange={(value) => {
              resetClient();
              setExternalRdp(value);
            }}
          />
        )}
        {internal ? (
          <Field label={t("connectionMethods.sshHost")} htmlFor={id + "-ssh"}>
            <Select
              id={id + "-ssh"}
              label={t("connectionMethods.sshHost")}
              value={sshHost?.id ?? ""}
              onChange={setHostId}
              options={[
                { value: "", label: t("welcome.newHost") },
                ...hosts.map((item) => ({
                  value: item.id,
                  label: `${item.name} · ${hostSubtitle(item.username, item.host, item.port)}`,
                })),
              ]}
            />
          </Field>
        ) : (
          <>
            {method === "serial" ? (
              <div className="connection-methods__fields">
                <Field label={t("connectionMethods.serial")} htmlFor={id + "-device"}>
                  <Select
                    id={id + "-device"}
                    label={t("connectionMethods.serial")}
                    value={device}
                    options={[
                      { value: "", label: t("common.none") },
                      ...(client?.devices ?? []).map((value) => ({ value, label: value })),
                    ]}
                    disabled={pending || !client?.devices.length}
                    onChange={(value) => {
                      setDevice(value);
                      clearError();
                    }}
                  />
                </Field>
                <Field label={t("connectionMethods.baud")} htmlFor={id + "-baud"}>
                  <Select
                    id={id + "-baud"}
                    label={t("connectionMethods.baud")}
                    value={rate}
                    options={(client?.rates ?? []).map((baud) => ({
                      value: String(baud),
                      label: String(baud),
                    }))}
                    disabled={pending || !client}
                    onChange={(value) => {
                      setRate(value);
                      clearError();
                    }}
                  />
                </Field>
              </div>
            ) : (
              <div className="connection-methods__fields">
                <Field label={t("host.address")} htmlFor={id + "-host"}>
                  <Input
                    id={id + "-host"}
                    name="host"
                    value={host}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={t("host.addressPlaceholder")}
                    disabled={pending}
                    aria-invalid={invalid === "host"}
                    aria-describedby={invalid === "host" ? id + "-error" : undefined}
                    onChange={(e) => {
                      setHost(e.target.value);
                      clearError();
                    }}
                  />
                </Field>
                <Field label={t("host.port")} htmlFor={id + "-port"}>
                  <Input
                    id={id + "-port"}
                    name="port"
                    inputMode="numeric"
                    value={ports[method]}
                    disabled={pending}
                    aria-invalid={invalid === "port"}
                    aria-describedby={invalid === "port" ? id + "-error" : undefined}
                    onChange={(e) => {
                      setPorts({ ...ports, [method]: e.target.value });
                      clearError();
                    }}
                  />
                </Field>
              </div>
            )}
            {embeddedRdp && <p className="dialog-text">{t("rdp.embeddedHint")}</p>}
            {method === "telnet" && (
              <p className="connection-methods__notice" role="alert">
                <AlertTriangle size={14} aria-hidden />
                {t("connectionMethods.plaintext")}
              </p>
            )}
            {method === "serial" && client && !client.devices.length && (
              <p className="dialog-text" role="status">
                {t("connectionMethods.noDevices")}
              </p>
            )}
            {loading && <p role="status">{t("common.loading")}</p>}
            {client && !local && (
              <p className="dialog-text" role="status">
                {t("connectionMethods.external", {
                  client: client.selected ? client.path : client.name,
                })}
              </p>
            )}
            {problem && (
              <p className="connection-methods__notice is-error" id={id + "-error"} role="alert">
                <AlertTriangle size={14} aria-hidden />
                {problem}
              </p>
            )}
          </>
        )}
      </form>
    </Dialog>
  );
}
