import { useId } from "react";

import { useTranslation } from "react-i18next";

import { FolderOpen, Plus, Trash2 } from "lucide-react";

import { isTauri } from "@/lib/api/ipc";

import { useSsh } from "@/store/session/ssh";

import type { SshSession } from "@/lib/api/types";

import { Button, IconButton } from "@/components/ui/form/Button";

import { Field, Input } from "@/components/ui/form/Field";

import { Select } from "@/components/ui/form/Select";

export function SessionChoice({
  label,
  value,
  onChange,
  sessions: providedSessions,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  sessions?: SshSession[];
}) {
  const { t } = useTranslation();
  const storeSessions = useSsh((state) => state.sessions);
  const sessions = providedSessions ?? storeSessions;
  const options = sessions.map((session) => ({
    value: session.id,
    label: session.title || session.address,
  }));
  if (value && !options.some((option) => option.value === value))
    options.push({ value, label: value });
  return (
    <Select
      label={label}
      value={value}
      options={[{ value: "", label: t("pluginChat.chooseSession") }, ...options]}
      onChange={onChange}
    />
  );
}

export function ConfigInput({
  label,
  value,
  onChange,
  secret = false,
  placeholder = "",
  onBrowse,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  secret?: boolean;
  placeholder?: string;
  onBrowse?: () => void;
}) {
  const id = useId();
  const { t } = useTranslation();
  return (
    <Field label={label} htmlFor={id}>
      <div className="plugin-chat-config__row">
        <Input
          id={id}
          type={secret ? "password" : "text"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
        />
        {onBrowse ? (
          <IconButton
            label={`${t("pluginChat.browse")} · ${label}`}
            disabled={!isTauri()}
            onClick={onBrowse}
          >
            <FolderOpen size={14} />
          </IconButton>
        ) : null}
      </div>
    </Field>
  );
}

export function StringList({
  label,
  values,
  onChange,
  session = false,
  sessions,
  onBrowse,
}: {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  session?: boolean;
  sessions?: SshSession[];
  onBrowse?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="plugin-chat-config__list">
      <legend>{label}</legend>
      {values.map((value, index) => (
        <div className="plugin-chat-config__row" key={index}>
          {session ? (
            <SessionChoice
              label={`${label} ${index + 1}`}
              value={value}
              sessions={sessions}
              onChange={(next) => onChange(values.map((item, at) => (at === index ? next : item)))}
            />
          ) : (
            <Input
              aria-label={`${label} ${index + 1}`}
              value={value}
              onChange={(event) =>
                onChange(values.map((item, at) => (at === index ? event.target.value : item)))
              }
            />
          )}
          <IconButton
            label={t("pluginChat.removeItem")}
            onClick={() => onChange(values.filter((_, at) => at !== index))}
          >
            <Trash2 size={13} />
          </IconButton>
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        onClick={() => onChange([...values, ""])}
        leading={<Plus size={13} />}
      >
        {t("pluginChat.addItem")}
      </Button>
      {onBrowse ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={!isTauri()}
          onClick={onBrowse}
          leading={<FolderOpen size={13} />}
        >
          {t("pluginChat.browse")}
        </Button>
      ) : null}
    </fieldset>
  );
}
