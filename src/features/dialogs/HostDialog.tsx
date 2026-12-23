import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { Field, Input, Switch, Textarea } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { PasswordInput } from "@/components/ui/form/PasswordInput";
import { Segmented } from "@/components/ui/form/Segmented";
import { TagInput, type TagInputHandle } from "@/components/ui/form/TagInput";
import { ColorPicker } from "@/components/ui/form/ColorPicker";
import { resolveAccent } from "@/lib/prefs/colors";
import { useResolvedTheme } from "@/lib/prefs/useResolvedTheme";
import { AUTH_LABELS, AUTH_METHODS } from "@/lib/prefs/labels";
import { api } from "@/lib/api/ipc";
import { captureError, notifyError, presentError } from "@/lib/api/errors";
import { HostProtocolFields, defaultSerial } from "./HostProtocolFields";
import type { AuthMethod, Host, HostProtocol, SerialOptions } from "@/lib/api/types";
import { useHosts } from "@/store/hosts/hosts";
import { toast } from "@/store/ui/toasts";
import { useWorkspace } from "@/store/workspace";
import { ConnectionRouteEditor } from "@/features/hosts/ConnectionRouteEditor";
import type { ConnectionRoute } from "@/lib/api/network";
import { useSettings } from "@/store/preferences/settings";
import { useDesktopHostEditor } from "./useDesktopHostEditor";
import "./hostDialog.css";

export interface HostFormState {
  name: string;
  protocol: HostProtocol;
  host: string;
  port: string;
  username: string;
  authMethod: AuthMethod;
  groupId: string;
  keyPath: string;
  keyContent: string;
  serialDevice: string;
  baudRate: string;
  serialOptions: SerialOptions;
  favorite: boolean;
  tags: string[];
  note: string;
  color: string | null;
}

export const EMPTY: HostFormState = {
  name: "",
  protocol: "ssh",
  host: "",
  port: "22",
  username: "",
  authMethod: "password",
  groupId: "",
  keyPath: "",
  keyContent: "",
  serialDevice: "",
  baudRate: "115200",
  serialOptions: defaultSerial,
  favorite: false,
  tags: [],
  note: "",
  color: null,
};

export function fromHost(host: Host): HostFormState {
  return {
    name: host.name,
    protocol: host.protocol ?? "ssh",
    host: host.protocol === "serial" ? "" : host.host,
    port: String(host.port),
    username: host.username,
    authMethod: host.authMethod,
    groupId: host.groupId ?? "",
    keyPath: host.keyPath ?? "",
    keyContent: "",
    serialDevice: host.serialDevice ?? "",
    serialOptions: host.serialOptions ?? defaultSerial,
    baudRate: String(host.baudRate ?? 115200),
    favorite: host.favorite,
    tags: host.tags,
    note: host.note ?? "",
    color: host.color,
  };
}

export function HostDialog({
  host,
  groupId,
  section,
  onClose,
}: {
  host: Host | null;
  groupId?: string | null;
  section?: "rdp";
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const settings = useSettings((state) => state.settings);
  const theme = useResolvedTheme(settings.theme);
  const groups = useHosts((state) => state.groups);
  const saveHostEditor = useHosts((state) => state.saveHostEditor);
  const openHost = useWorkspace((state) => state.openHost);
  const [form, setForm] = useState<HostFormState>(
    host ? fromHost(host) : { ...EMPTY, groupId: groupId ?? "" },
  );
  const sshHostId = host && !host.source && (host.protocol ?? "ssh") === "ssh" ? host.id : null;
  const desktop = useDesktopHostEditor(host, form, section);
  const acceptsPassword =
    form.protocol === "rdp" ||
    form.protocol === "vnc" ||
    (form.protocol === "ssh" && ["password", "keyboardInteractive"].includes(form.authMethod));
  const sameCredentialProtocol = (host?.protocol ?? "ssh") === form.protocol;
  // An unread route must never be submitted as an empty proxy and jump list.
  const [route, setRoute] = useState<ConnectionRoute | null>(
    sshHostId === null ? { proxy: "", jumpHosts: [] } : null,
  );
  const [routeError, setRouteError] = useState("");
  const [routeAttempt, setRouteAttempt] = useState(0);
  const routeToSave = form.protocol === "ssh" ? route : { proxy: "", jumpHosts: [] };
  const [keySource, setKeySource] = useState<"file" | "content">("file");
  const [errors, setErrors] = useState<{
    name?: string;
    host?: string;
    port?: string;
    key?: string;
  }>({});
  const [saving, setSaving] = useState(false);
  const [password, setPassword] = useState("");
  const [sshPassword, setSshPassword] = useState(false);
  const savedPassword =
    form.protocol === "ssh" ? sshPassword && sameCredentialProtocol : desktop.savedPassword;
  const [removePassword, setRemovePassword] = useState(false);
  const [credentialStatusError, setCredentialStatusError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const credentialError =
    saveError ??
    (acceptsPassword && sameCredentialProtocol && !password ? credentialStatusError : null);
  // If credential storage fails after creating a host, retry updates that host.
  const [persistedHost, setPersistedHost] = useState(host?.source ? null : host);
  const pendingSave = useRef(false);
  const tagInput = useRef<TagInputHandle>(null);
  const existingTags = useHosts((state) => state.hosts);

  useEffect(() => {
    if (sshHostId === null) return;
    let active = true;
    void api
      .credentialStatus(sshHostId)
      .then((saved) => {
        if (active) setSshPassword(saved);
      })
      .catch((cause: unknown) => {
        if (active) {
          const failure = captureError(cause, {
            domain: "hosts",
            operation: "credentialStatus",
          });
          setCredentialStatusError(failure.userMessage);
        }
      });
    return () => {
      active = false;
    };
  }, [sshHostId]);

  useEffect(() => {
    if (sshHostId === null) return;
    let active = true;
    api
      .connectionRoute(sshHostId)
      .then((value) => {
        if (active) setRoute(value);
      })
      .catch((cause) => {
        if (active) {
          const failure = captureError(cause, { domain: "hosts", operation: "routeLoad" });
          setRouteError(failure.userMessage);
        }
      });
    return () => {
      active = false;
    };
  }, [sshHostId, routeAttempt]);

  const set = <K extends keyof HostFormState>(key: K, value: HostFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const submit = async () => {
    if (pendingSave.current || !routeToSave || !desktop.ready) return;
    const nextErrors: typeof errors = {};
    if (!form.name.trim()) {
      nextErrors.name = t("error.required");
    }
    if (!(form.protocol === "serial" ? form.serialDevice.trim() : form.host.trim())) {
      nextErrors.host = t("error.required");
    }
    const port = form.protocol === "serial" ? 1 : Number(form.port);
    if (
      form.protocol !== "serial" &&
      (!/^\d+$/.test(form.port.trim()) || !Number.isInteger(port) || port < 1 || port > 65535)
    ) {
      nextErrors.port = t("error.invalidPort");
    }
    if (
      form.protocol === "ssh" &&
      form.authMethod === "key" &&
      !(keySource === "file" ? form.keyPath.trim() : form.keyContent.trim())
    )
      nextErrors.key = t("host.keyRequired");
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    pendingSave.current = true;
    setSaving(true);
    let keyPath =
      form.protocol === "ssh" && form.authMethod === "key" ? form.keyPath.trim() || null : null;
    if (
      form.protocol === "ssh" &&
      form.authMethod === "key" &&
      keySource === "content" &&
      form.keyContent.trim()
    ) {
      try {
        keyPath = await api.keyImport(form.keyContent);
      } catch (error) {
        notifyError(error, { domain: "hosts", operation: "keyImport" });
        setSaving(false);
        pendingSave.current = false;
        return;
      }
    }

    const input = {
      name: form.name.trim(),
      host: form.protocol === "serial" ? form.serialDevice.trim() : form.host.trim(),
      port,
      protocol: form.protocol,
      username: ["ssh", "rdp", "vnc"].includes(form.protocol) ? form.username.trim() : "",
      authMethod: form.protocol === "ssh" ? form.authMethod : "agent",
      groupId: form.groupId || null,
      keyPath: form.protocol === "ssh" ? keyPath : null,
      serialDevice: form.protocol === "serial" ? form.serialDevice.trim() : null,
      baudRate: form.protocol === "serial" ? Number(form.baudRate) : null,
      serialOptions: form.protocol === "serial" ? form.serialOptions : null,
      favorite: form.favorite,
      tags: tagInput.current?.getValue() ?? form.tags,
      note: form.note.trim() || null,
      color: form.color,
    };

    try {
      const result = await saveHostEditor({
        id: persistedHost?.id ?? null,
        input,
        route: routeToSave,
        desktop: desktop.edit,
        credential:
          acceptsPassword && password.length > 0
            ? { action: "save", password }
            : acceptsPassword && sameCredentialProtocol && removePassword
              ? { action: "forget" }
              : { action: "keep" },
      });
      const saved = result.host;
      if (result.credentialError != null) {
        setPersistedHost(saved);
        desktop.committed(saved);
        setSaveError(
          t("host.credentialSaveFailed", { error: presentError(result.credentialError) }),
        );
        return;
      }
      if (!host || host.source) openHost(saved);
      setPassword("");
      onClose();
    } catch (cause) {
      const failure = captureError(cause, { domain: "hosts", operation: "saveEditor" });
      setSaveError(failure.userMessage);
    } finally {
      pendingSave.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      title={
        host?.source ? t("hostSources.saveCopy") : host ? t("host.editTitle") : t("host.newTitle")
      }
      closeLabel={t("common.close")}
      onClose={onClose}
      width={540}
      dismissible={!saving}
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={saving || !routeToSave || !desktop.ready}
            onClick={() => void submit()}
          >
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form
        className="form-grid host-form"
        inert={saving}
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label={t("host.name")} error={errors.name} htmlFor="host-name">
          <Input
            id="host-name"
            autoFocus={!section}
            value={form.name}
            placeholder={t("host.namePlaceholder")}
            onChange={(event) => set("name", event.target.value)}
          />
        </Field>

        <HostProtocolFields
          form={form}
          set={set}
          errors={errors}
          savedSsh={persistedHost !== null && (persistedHost.protocol ?? "ssh") === "ssh"}
          routeLoad={
            routeToSave
              ? null
              : {
                  error: routeError,
                  retry: () => {
                    setRouteError("");
                    setRouteAttempt((attempt) => attempt + 1);
                  },
                }
          }
          changeProtocol={(protocol, port) => {
            setForm((current) => ({ ...current, protocol, port }));
            setPassword("");
            setRemovePassword(false);
            setErrors({});
            setSaveError(null);
          }}
        />
        {["ssh", "rdp", "vnc"].includes(form.protocol) && (
          <div className="form-row">
            <Field label={t("host.username")} htmlFor="host-user" className="grow">
              <Input
                id="host-user"
                value={form.username}
                placeholder={t("host.usernamePlaceholder")}
                spellCheck={false}
                onChange={(event) => set("username", event.target.value)}
              />
            </Field>
            {desktop.domain}
            {form.protocol === "ssh" && (
              <Field label={t("host.authMethod")} htmlFor="host-auth" className="grow">
                <Select
                  id="host-auth"
                  label={t("host.authMethod")}
                  value={form.authMethod}
                  options={AUTH_METHODS.map((method) => ({
                    value: method,
                    label: t(AUTH_LABELS[method]),
                  }))}
                  onChange={(value) => set("authMethod", value as AuthMethod)}
                />
              </Field>
            )}
          </div>
        )}

        {acceptsPassword ? (
          <Field
            label={t("connect.password")}
            htmlFor="host-password"
            hintPresentation={removePassword || desktop.changedIdentity ? "inline" : undefined}
            hint={
              removePassword || (desktop.changedIdentity && !password)
                ? t("host.passwordRemoveHint")
                : savedPassword
                  ? t("host.passwordSavedHint")
                  : t("host.passwordHint")
            }
            error={credentialError ?? undefined}
          >
            <div className="field-row host-form__password">
              <PasswordInput
                id="host-password"
                autoComplete="new-password"
                disabled={saving}
                placeholder={savedPassword && !removePassword ? "••••••••" : undefined}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setSaveError(null);
                  if (event.target.value) setRemovePassword(false);
                }}
              />
              {savedPassword ? (
                <Button
                  size="sm"
                  variant={removePassword ? "ghost" : "ghost-danger"}
                  disabled={saving}
                  onClick={() => {
                    setRemovePassword(!removePassword);
                    setPassword("");
                    setSaveError(null);
                  }}
                >
                  {removePassword ? t("common.undo") : t("host.removePassword")}
                </Button>
              ) : null}
            </div>
          </Field>
        ) : null}

        {desktop.settings}

        <div className="form-row">
          <Field label={t("host.group")} htmlFor="host-group" className="grow">
            <Select
              id="host-group"
              label={t("host.group")}
              value={form.groupId}
              options={[
                { value: "", label: t("common.none") },
                ...groups.map((group) => ({ value: group.id, label: group.name })),
              ]}
              onChange={(value) => set("groupId", value)}
            />
          </Field>
          <Field label={t("host.favorite")} className="switch-field">
            <Switch
              label={t("host.favorite")}
              checked={form.favorite}
              onChange={(favorite) => set("favorite", favorite)}
            />
          </Field>
        </div>

        {form.protocol === "ssh" && form.authMethod === "key" ? (
          <>
            <Field label={t("host.keySource")} error={errors.key}>
              <Segmented
                label={t("host.keySource")}
                value={keySource}
                options={[
                  { value: "file", label: t("host.keySourceFile") },
                  { value: "content", label: t("host.keySourceContent") },
                ]}
                onChange={(value: "file" | "content") => setKeySource(value)}
              />
            </Field>
            {keySource === "file" ? (
              <Field label={t("host.keyFile")} htmlFor="host-key-path">
                <div className="field-row">
                  <Input
                    id="host-key-path"
                    value={form.keyPath}
                    placeholder="~/.ssh/id_ed25519"
                    spellCheck={false}
                    onChange={(event) => set("keyPath", event.target.value)}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void api
                        .keyPick()
                        .then((path) => {
                          if (path) {
                            set("keyPath", path);
                          }
                        })
                        .catch((error: unknown) => toast(presentError(error), "error"));
                    }}
                  >
                    {t("common.browse")}
                  </Button>
                </div>
              </Field>
            ) : (
              <Field label={t("host.keyContent")} htmlFor="host-key-content">
                <Textarea
                  id="host-key-content"
                  className="td-code-editor"
                  rows={3}
                  spellCheck={false}
                  value={form.keyContent}
                  onChange={(event) => set("keyContent", event.target.value)}
                />
              </Field>
            )}
          </>
        ) : null}

        {credentialError && !acceptsPassword ? (
          <p className="td-field__error" role="alert">
            {credentialError}
          </p>
        ) : null}

        {form.protocol === "ssh" && route && (
          <ConnectionRouteEditor hostId={host?.id} value={route} onChange={setRoute} />
        )}

        <Field label={t("color.host")}>
          <div className="field-row">
            <ColorPicker
              label={t("color.host")}
              value={form.color ?? resolveAccent(settings.accent, theme)}
              defaultValue={resolveAccent(settings.accent, theme)}
              onChange={(color) => set("color", color)}
              onReset={() => set("color", null)}
            />
            <Button
              size="sm"
              variant="ghost"
              disabled={!form.color}
              onClick={() => set("color", null)}
            >
              {t("color.clearHost")}
            </Button>
          </div>
        </Field>

        <Field label={t("host.tags")}>
          <TagInput
            ref={tagInput}
            suggestions={Array.from(new Set(existingTags.flatMap((item) => item.tags)))}
            label={t("host.tags")}
            value={form.tags}
            placeholder={t("host.tagsPlaceholder")}
            onChange={(tags) => set("tags", tags)}
          />
        </Field>

        <Field label={t("host.note")} htmlFor="host-note">
          <Textarea
            id="host-note"
            rows={3}
            value={form.note}
            onChange={(event) => set("note", event.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}
