import {
  CheckCheck,
  ChevronDown,
  CircleHelp,
  ShieldCheck,
  ShieldOff,
  Sparkles,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Menu } from "@/components/ui/overlay/Menu";
import { CHAT_MODES, type PluginChatBlock } from "@/lib/plugins/services/pluginChat";

type Mode = PluginChatBlock["mode"];

function modeIcons() {
  return {
    ask: <CircleHelp size={13} />,
    approve: <CheckCheck size={13} />,
    full: <ShieldOff size={13} />,
    readOnly: <ShieldCheck size={13} />,
  };
}

export function PluginChatModelPicker({
  active,
  block,
  busy,
  preparing,
  unsupportedReadOnly,
  update,
}: {
  active: boolean;
  block: PluginChatBlock;
  busy: boolean;
  preparing: boolean;
  unsupportedReadOnly: (protocol: string | undefined) => boolean;
  update: (next: PluginChatBlock | ((previous: PluginChatBlock) => PluginChatBlock)) => void;
}) {
  const { t } = useTranslation();
  return (
    <Menu
      label={t("pluginChat.model")}
      className="plugin-chat__model"
      menuClassName="plugin-chat__model-menu"
      disabled={busy || active || preparing || !block.models.length}
      trigger={
        <>
          <Sparkles size={13} aria-hidden="true" />
          <span className="plugin-chat__control-label">
            {block.models.find((item) => item.id === block.modelId)?.label ||
              t("pluginChat.chooseProfile")}
          </span>
          <ChevronDown size={11} aria-hidden="true" />
        </>
      }
      items={block.models.map((item) => ({
        label: item.label,
        checked: item.id === block.modelId,
        disabled:
          block.mode === "readOnly" &&
          unsupportedReadOnly(
            block.config?.profiles.find((entry) => entry.id === item.id)?.protocol,
          ),
        onSelect: () => update((previous) => ({ ...previous, modelId: item.id })),
      }))}
    />
  );
}

export function PluginChatPermissionPicker({
  active,
  block,
  busy,
  preparing,
  protocol,
  setMode,
  unsupportedReadOnly,
}: {
  active: boolean;
  block: PluginChatBlock;
  busy: boolean;
  preparing: boolean;
  protocol: string | undefined;
  setMode: (mode: Mode) => void;
  unsupportedReadOnly: (protocol: string | undefined) => boolean;
}) {
  const { t } = useTranslation();
  const icons = modeIcons();
  const unavailable = unsupportedReadOnly(protocol);
  return (
    <Menu
      label={t("pluginChat.mode")}
      className={`plugin-chat__mode${block.mode === "full" ? " is-full" : ""}`}
      menuClassName="plugin-chat__permissions-menu"
      disabled={busy || active || preparing}
      trigger={
        <>
          {icons[block.mode]}
          <span className="plugin-chat__control-label">{t(`pluginChat.modes.${block.mode}`)}</span>
          <ChevronDown size={11} aria-hidden="true" />
        </>
      }
      items={CHAT_MODES.map((mode) => ({
        label: t(`pluginChat.modes.${mode}`),
        description:
          mode === "readOnly" && unavailable
            ? t("pluginChat.readOnlyUnavailable")
            : t(`pluginChat.modeHints.${mode}`),
        disabled: mode === "readOnly" && unavailable,
        checked: mode === block.mode,
        icon: icons[mode],
        onSelect: () => setMode(mode),
      }))}
    />
  );
}
