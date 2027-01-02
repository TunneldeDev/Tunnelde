import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Menu } from "@/components/ui/overlay/Menu";
import { ChevronDown, Check } from "lucide-react";
import { connectHostDirectly } from "@/lib/session/connections/connectHost";
import {
  cancelHostEditor,
  finishHostEditor,
  markHostEditor,
  type HostEditState,
} from "@/store/workspace/hostEditor";
import { type HostFormState, newHostForm, fromHost } from "./model";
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
import { HostProtocolFields } from "./HostProtocolFields";
import type { AuthMethod } from "@/lib/api/types";
import { useDialogs } from "@/store/ui/dialogs";
import { useHosts } from "@/store/hosts/hosts";
import { useForwardingHosts } from "@/features/forwarding/data/hosts";
import { toast } from "@/store/ui/toasts";

import { ConnectionRouteEditor } from "@/features/hosts/ConnectionRouteEditor";
import type { ConnectionRoute } from "@/lib/api/network";
import { useSettings } from "@/store/preferences/settings";
import { useDesktopHostEditor } from "./useDesktopHostEditor";
import "./editor.css";

export function HostEditor({ tabId, edit }: { tabId: string; edit: HostEditState }) {
  const { initial: host, groupId, section } = edit;
  const scope = edit.scope ?? "main";
  const prefix = useId();
  const root = useRef<HTMLFormElement>(null);
  const [replacing, setReplacing] = useState(false);
  const [typingTag, setTypingTag] = useState(false);
  const [baseline] = useState<HostFormState>(() =>
    host ? fromHost(host) : newHostForm(groupId, edit.protocol),
  );
  const [originalRoute, setOriginalRoute] = useState<ConnectionRoute>({ proxy: "", jumpHosts: [] });

  const { t } = useTranslation();
  const settings = useSettings((state) => state.settings);
  const theme = useResolvedTheme(settings.theme);
  const mainGroups = useHosts((state) => state.groups);
  const saveMainHostEditor = useHosts((state) => state.saveHostEditor);
  const saveForwardingHostEditor = useForwardingHosts((state) => state.saveHostEditor);
  const forwardingGroups = useForwardingHosts((state) => state.groups);
  const groups = scope === "forwarding" ? forwardingGroups : mainGroups;
  const saveHostEditor = scope === "forwarding" ? saveForwardingHostEditor : saveMainHostEditor;
  const [form, setForm] = useState(baseline);
  const sshHostId = host && !host.source && (host.protocol ?? "ssh") === "ssh" ? host.id : null;
  const desktop = useDesktopHostEditor(host, form, prefix, section);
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
  const mainHosts = useHosts((state) => state.hosts);
  const forwardingHosts = useForwardingHosts((state) => state.hosts);
  const existingTags = scope === "forwarding" ? forwardingHosts : mainHosts;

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
        if (active) {
          setOriginalRoute(value);
          setRoute(value);
        }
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

  const dirty =
    JSON.stringify(form) !== JSON.stringify(baseline) ||
    !!password ||
    removePassword ||
    desktop.dirty ||
    typingTag ||
    (!!route && JSON.stringify(route) !== JSON.stringify(originalRoute));
  useLayoutEffect(() => markHostEditor(tabId, dirty, saving), [tabId, dirty, saving]);
  useLayoutEffect(() => {
    const first = root.current?.querySelector<HTMLElement>(
      ".has-error input, .has-error textarea, .has-error button,.td-field__error",
    );
    if (!first) return;
    const group = first.closest("details");
    if (group) group.open = true;
    first.focus();
    first.scrollIntoView?.({ block: "nearest" });
  }, [errors, saveError]);
  const submit = async (connect = false) => {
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
        scope,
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
      setPassword("");
      finishHostEditor(tabId, saved, connect);
      if (connect && (saved.protocol ?? "ssh") === "ssh" && !settings.hostDirectConnect)
        useDialogs.getState().openConnect(saved, "terminal");
      else if (connect)
        void connectHostDirectly(saved).catch((error) =>
          notifyError(error, { domain: "hosts", operation: "connect" }),
        );
    } catch (cause) {
      const failure = captureError(cause, { domain: "hosts", operation: "saveEditor" });
      setSaveError(failure.userMessage);
    } finally {
      pendingSave.current = false;
      setSaving(false);
    }
  };

  const blocked = saving || !routeToSave || !desktop.ready;
  const title = host?.source
    ? t("hostSources.saveCopy")
    : host
      ? t("host.editTitle")
      : t("host.newTitle");
  return (
    <div className="host-editor" data-replace-preview>
      <header className="host-editor__head">
        <h1>
          {title}
          {host && <span> · {host.name}</span>}
        </h1>
        <div className="host-editor__actions">
          <Button
            variant="ghost"
            disabled={saving}
            onClick={() => cancelHostEditor(tabId, persistedHost ?? undefined)}
          >
            {t("common.cancel")}
          </Button>
          <div className="host-editor__save">
            <Button variant="primary" disabled={blocked} onClick={() => void submit()}>
              {t("common.save")}
            </Button>
            <Menu
              label={t("host.saveOptions")}
              disabled={blocked}
              trigger={<ChevronDown size={14} />}
              items={[{ label: t("host.saveConnect"), onSelect: () => void submit(true) }]}
            />
          </div>
        </div>
      </header>
      <form
        ref={root}
        className="host-form"
        inert={saving}
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="host-form__inner form-grid">
          <h2>{t("host.basic")}</h2>
          <div className="host-form__connection">
            <Field label={t("host.name")} error={errors.name} htmlFor={prefix + "host-name"}>
              <Input
                id={prefix + "host-name"}
                autoFocus={!section}
                value={form.name}
                placeholder={t("host.namePlaceholder")}
                onChange={(event) => set("name", event.target.value)}
              />
            </Field>

            <HostProtocolFields
              prefix={prefix}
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
                setReplacing(false);
                setErrors({});
                setSaveError(null);
              }}
              protocols={scope === "forwarding" ? ["ssh"] : undefined}
            />
          </div>
          {["ssh", "rdp", "vnc"].includes(form.protocol) && <h2>{t("host.identity")}</h2>}
          {["ssh", "rdp", "vnc"].includes(form.protocol) && (
            <div className="form-row">
              <Field label={t("host.username")} htmlFor={prefix + "host-user"} className="grow">
                <Input
                  id={prefix + "host-user"}
                  value={form.username}
                  placeholder={t("host.usernamePlaceholder")}
                  spellCheck={false}
                  onChange={(event) => set("username", event.target.value)}
                />
              </Field>
              {desktop.domain}
              {form.protocol === "ssh" && (
                <Field label={t("host.authMethod")} htmlFor={prefix + "host-auth"} className="grow">
                  <Select
                    id={prefix + "host-auth"}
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
              htmlFor={
                savedPassword && !replacing && !password ? undefined : prefix + "host-password"
              }
              hintPresentation={removePassword || desktop.changedIdentity ? "inline" : undefined}
              hint={
                removePassword || (desktop.changedIdentity && !password)
                  ? t("host.passwordRemoveHint")
                  : savedPassword
                    ? undefined
                    : t("host.passwordHint")
              }
              error={credentialError ?? undefined}
            >
              <div className="field-row host-form__password">
                {savedPassword && !replacing && !password ? (
                  <>
                    {!removePassword && (
                      <span className="host-form__saved">
                        <Check size={14} />
                        {t("host.stored")}
                      </span>
                    )}
                    <Button
                      size="sm"
                      onClick={() => {
                        setReplacing(true);
                        setRemovePassword(false);
                      }}
                    >
                      {t("host.replace")}
                    </Button>
                  </>
                ) : (
                  <PasswordInput
                    autoFocus={replacing}
                    id={prefix + "host-password"}
                    autoComplete="new-password"
                    disabled={saving}
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setSaveError(null);
                      if (event.target.value) setRemovePassword(false);
                    }}
                  />
                )}
                {savedPassword ? (
                  <Button
                    size="sm"
                    variant={removePassword ? "ghost" : "ghost-danger"}
                    disabled={saving}
                    onClick={() => {
                      setRemovePassword(!removePassword);
                      setReplacing(false);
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
                <Field label={t("host.keyFile")} htmlFor={prefix + "host-key-path"}>
                  <div className="field-row">
                    <Input
                      id={prefix + "host-key-path"}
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
                <Field label={t("host.keyContent")} htmlFor={prefix + "host-key-content"}>
                  <Textarea
                    id={prefix + "host-key-content"}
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

          {desktop.settings}
          {form.protocol === "ssh" && route && (
            <ConnectionRouteEditor
              expanded={section === "route"}
              hostId={host?.id}
              value={route}
              onChange={setRoute}
            />
          )}

          <details className="host-form__advanced">
            <summary>{t("host.organization")}</summary>
            <div className="form-grid">
              <div className="form-row">
                <Field label={t("host.group")} htmlFor={prefix + "host-group"} className="grow">
                  <Select
                    id={prefix + "host-group"}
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
                  onDraftChange={setTypingTag}
                  ref={tagInput}
                  suggestions={Array.from(new Set(existingTags.flatMap((item) => item.tags)))}
                  label={t("host.tags")}
                  value={form.tags}
                  placeholder={t("host.tagsPlaceholder")}
                  onChange={(tags) => set("tags", tags)}
                />
              </Field>

              <Field label={t("host.note")} htmlFor={prefix + "host-note"}>
                <Textarea
                  id={prefix + "host-note"}
                  rows={3}
                  value={form.note}
                  onChange={(event) => set("note", event.target.value)}
                />
              </Field>
            </div>
          </details>
        </div>
      </form>
    </div>
  );
}
