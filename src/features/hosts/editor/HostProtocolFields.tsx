import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Field, Input } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { Segmented } from "@/components/ui/form/Segmented";
import type { HostProtocol, SerialOptions } from "@/lib/api/types";
import { connectionClient } from "@/lib/api/connections/clients";
import type { HostFormState } from "./model";

export const defaultSerial: SerialOptions = {
  dataBits: 8,
  stopBits: "1",
  parity: "n",
  flowControl: "N",
};
export const defaultPorts = { ssh: "22", rdp: "3389", vnc: "5900", telnet: "23", serial: "" };
interface Props {
  prefix: string;
  form: HostFormState;
  set: <K extends keyof HostFormState>(key: K, value: HostFormState[K]) => void;
  errors: { host?: string; port?: string };
  changeProtocol: (p: HostProtocol, port: string) => void;
  savedSsh: boolean;
  routeLoad: { error: string; retry: () => void } | null;
  protocols?: HostProtocol[];
}
export function HostProtocolFields({
  prefix,
  form,
  set,
  errors,
  changeProtocol,
  savedSsh,
  routeLoad,
  protocols,
}: Props) {
  const { t } = useTranslation();
  const ports = useRef({ ...defaultPorts });
  return (
    <>
      <Field label={t("host.protocol")} className="host-form__protocol">
        <Segmented
          label={t("host.protocol")}
          value={form.protocol}
          options={(protocols ?? ["ssh", "rdp", "vnc", "telnet", "serial"]).map((value) => ({
            value,
            label:
              value === "serial"
                ? t("connectionMethods.serial")
                : ({ ssh: "SSH", rdp: "RDP", vnc: "VNC", telnet: "Telnet" } as const)[value],
          }))}
          onChange={(protocol: HostProtocol) => {
            if (protocol === form.protocol) return;
            ports.current[form.protocol] = form.port;
            changeProtocol(protocol, ports.current[protocol]);
          }}
        />
        {savedSsh && form.protocol !== "ssh" && (
          <div className="host-form__notice" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{t("host.removeSshSettings")}</span>
          </div>
        )}
        {routeLoad &&
          (routeLoad.error ? (
            <div className="host-form__notice is-error" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>
                <strong>{t("network.route")}</strong>
                {routeLoad.error}
              </span>
              <Button size="sm" onClick={routeLoad.retry}>
                {t("common.retry")}
              </Button>
            </div>
          ) : (
            <p className="td-field__hint" role="status">
              {t("network.route")} · {t("common.loading")}
            </p>
          ))}
      </Field>
      {form.protocol === "serial" ? (
        <SerialFields prefix={prefix} form={form} set={set} errors={errors} />
      ) : (
        <div className="form-row">
          <Field
            label={t("host.address")}
            error={errors.host}
            htmlFor={prefix + "host-address"}
            className="grow"
          >
            <Input
              id={prefix + "host-address"}
              value={form.host}
              placeholder={t("host.addressPlaceholder")}
              spellCheck={false}
              onChange={(event) => set("host", event.target.value)}
            />
          </Field>
          <Field
            label={t("host.port")}
            error={errors.port}
            htmlFor={prefix + "host-port"}
            className="port"
          >
            <Input
              id={prefix + "host-port"}
              inputMode="numeric"
              value={form.port}
              onChange={(event) => set("port", event.target.value.replace(/[^\d]/g, ""))}
            />
          </Field>
        </div>
      )}
      {form.protocol === "telnet" && (
        <p className="td-field__hint">{t("connectionMethods.plaintext")}</p>
      )}
    </>
  );
}

function SerialFields({
  prefix,
  form,
  set,
  errors,
}: Pick<Props, "prefix" | "form" | "set" | "errors">) {
  const { t } = useTranslation();
  const [devices, setDevices] = useState<string[]>([]);
  const [revision, refresh] = useState(0);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  useEffect(() => {
    let live = true;
    void connectionClient("serial").then(
      (info) => {
        if (live) {
          setDevices(info.devices);
          setStatus("ready");
        }
      },
      () => {
        if (live) {
          setDevices([]);
          setStatus("error");
        }
      },
    );
    return () => {
      live = false;
    };
  }, [revision]);
  const field = (
    key: keyof SerialOptions | "baudRate",
    label: string,
    choices: (string | number)[],
    labels?: string[],
  ) => {
    const id = prefix + "host-" + key;
    return (
      <Field key={key} label={label} htmlFor={id} className="grow">
        <Select
          id={id}
          label={label}
          value={key === "baudRate" ? form.baudRate : String(form.serialOptions[key])}
          options={choices.map((value, i) => ({
            value: String(value),
            label: labels?.[i] ?? String(value),
          }))}
          onChange={(v) =>
            key === "baudRate"
              ? set("baudRate", v)
              : set("serialOptions", {
                  ...form.serialOptions,
                  [key]: key === "dataBits" ? Number(v) : v,
                })
          }
        />
      </Field>
    );
  };
  return (
    <>
      <Field
        label={t("connectionMethods.serial")}
        htmlFor={prefix + "host-device"}
        error={errors.host}
        hint={
          status === "error"
            ? t("connectionMethods.scanFailed")
            : status === "ready" && !devices.length
              ? t("connectionMethods.noDevices")
              : undefined
        }
      >
        <div className="field-row">
          <Input
            id={prefix + "host-device"}
            value={form.serialDevice}
            placeholder="COM3 / /dev/ttyUSB0"
            spellCheck={false}
            onChange={(e) => set("serialDevice", e.target.value)}
          />
          <Button
            size="sm"
            disabled={status === "loading"}
            onClick={() => {
              setStatus("loading");
              refresh((i) => i + 1);
            }}
          >
            {t("common.refresh")}
          </Button>
        </div>
        {devices.length > 0 && (
          <Select
            label={t("connectionMethods.serial")}
            value={devices.includes(form.serialDevice) ? form.serialDevice : ""}
            options={[
              { value: "", label: t("connectionMethods.serial") },
              ...devices.map((value) => ({ value, label: value })),
            ]}
            onChange={(v) => set("serialDevice", v)}
          />
        )}
      </Field>
      <div className="form-row">
        {field(
          "baudRate",
          t("host.serialBaud"),
          [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400],
        )}
        {field("dataBits", t("host.dataBits"), [5, 6, 7, 8])}
      </div>
      <div className="form-row">
        {field("stopBits", t("host.stopBits"), ["1", "1.5", "2"])}
        {field(
          "parity",
          t("host.parity"),
          ["n", "o", "e", "m", "s"],
          [t("common.none"), t("host.odd"), t("host.even"), "Mark", "Space"],
        )}
        {field(
          "flowControl",
          t("host.flowControl"),
          ["N", "X", "R", "D"],
          [t("common.none"), "XON/XOFF", "RTS/CTS", "DSR/DTR"],
        )}
      </div>
    </>
  );
}
