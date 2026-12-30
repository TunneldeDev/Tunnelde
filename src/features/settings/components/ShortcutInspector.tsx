import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, CircleHelp, CircleStop } from "lucide-react";
import { Field } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { Disclosure } from "@/components/ui/layout/Disclosure";
import { displayShortcut, type ShortcutCommand } from "@/lib/keyboard/registry";
import {
  previewBinding,
  previewFocus,
  previewShortcut,
  previewTargets,
  type PreviewTarget,
} from "../data/shortcutPreview";
import type { SettingsControlState } from "./controlState";
import type { KeyboardShortcutsData } from "./KeyboardShortcutsView";
import "../keyboard/shortcutInspector.css";

type InspectorProps = Pick<KeyboardShortcutsData, "definitions" | "overrides" | "rules"> & {
  open: boolean;
  setOpen: (open: boolean) => void;
  selected: string | null;
  select: (binding: string) => void;
  search: string;
  rows: { item: ShortcutCommand; keys: string[] }[];
  label: (command: ShortcutCommand) => string;
  useViewState: SettingsControlState;
};

export function ShortcutInspector({
  open,
  setOpen,
  selected,
  select,
  search,
  rows,
  label,
  useViewState,
  definitions,
  overrides,
  rules,
}: InspectorProps) {
  const { t } = useTranslation();
  const id = useId();
  const [target, setTarget] = useViewState<PreviewTarget>("settings:shortcuts:target", "terminal");
  const [detached, setDetached] = useViewState("settings:shortcuts:detached", false);
  const focus = previewFocus(target);
  const choices = useMemo(() => {
    const keys = new Map<string, string>();
    function add(key: string) {
      const binding = previewBinding(key);
      if (!binding) return;
      const display = displayShortcut(binding);
      if (!keys.has(display)) keys.set(display, binding);
    }
    // Keep an explicitly chosen key even if it is unassigned or filtered out.
    if (search) add(search);
    // Start on the actual copy binding so changing the terminal selection
    // immediately illustrates the difference on platforms with Ctrl+C.
    else {
      const copy = rows.find(({ item }) => item.id === "terminal.copy")?.keys[0];
      if (copy) add(copy);
    }
    for (const row of rows) for (const key of row.keys) add(key);
    if (selected) add(selected);
    return [...keys].map(([label, value]) => ({ value, label }));
  }, [rows, search, selected]);
  const current =
    (selected && choices.find((choice) => choice.label === displayShortcut(selected))) ||
    choices[0];
  const result =
    open && current
      ? previewShortcut({ binding: current.value, target, detached, definitions, overrides, rules })
      : null;
  const outcome = result?.outcome;
  const Icon =
    outcome === "consumed" || outcome === "terminalConsumed"
      ? CircleStop
      : outcome === "maybe" || outcome === "terminalMaybe"
        ? CircleHelp
        : ArrowRight;
  return (
    <Disclosure
      className="shortcut-inspector"
      data-shortcut-recorder
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      heading={t("shortcuts.preview.title")}
      summary={current ? `${current.label} · ${t(`shortcuts.preview.${target}`)}` : undefined}
    >
      {open && (
        <>
          <p>{t("shortcuts.preview.hint")}</p>
          <div className="shortcut-inspector__fields">
            <Field label={t("shortcuts.preview.key")} htmlFor={id + "-key"}>
              <Select
                id={id + "-key"}
                label={t("shortcuts.preview.key")}
                value={current?.value ?? ""}
                disabled={!current}
                options={choices}
                onChange={select}
              />
            </Field>
            <Field label={t("shortcuts.preview.focus")} htmlFor={id + "-focus"}>
              <Select
                id={id + "-focus"}
                label={t("shortcuts.preview.focus")}
                value={target}
                options={previewTargets.map((value) => ({
                  value,
                  label: t(`shortcuts.preview.${value}`),
                }))}
                onChange={(next) => setTarget(next as PreviewTarget)}
              />
            </Field>
            {focus.canDetach && (
              <Field label={t("shortcuts.preview.window")} htmlFor={id + "-window"}>
                <Select
                  id={id + "-window"}
                  label={t("shortcuts.preview.window")}
                  value={detached ? "detached" : "main"}
                  options={[
                    { value: "main", label: t("shortcuts.preview.main") },
                    { value: "detached", label: t("shortcuts.preview.detached") },
                  ]}
                  onChange={(next) => setDetached(next === "detached")}
                />
              </Field>
            )}
          </div>
          <div className="shortcut-inspector__result" aria-live="polite" aria-atomic="true">
            {!result ? (
              <p>{t("shortcuts.preview.empty")}</p>
            ) : (
              <>
                <strong>
                  <Icon size={15} aria-hidden="true" />
                  {t(`shortcuts.preview.${result.outcome}`)}
                </strong>
                {result.localOnly && <p>{t("shortcuts.preview.localOnly")}</p>}
                {result.reserved && (
                  <p>
                    {t(focus.terminal ? "shortcuts.preview.protected" : "shortcuts.preview.input")}
                  </p>
                )}
                {target !== "remote" && !result.steps.length && !result.reserved && (
                  <p>{t("shortcuts.preview.noMatch")}</p>
                )}
                {result.steps.length > 0 && (
                  <ol aria-label={t("shortcuts.preview.order")}>
                    {result.steps.map(({ command, binding, rule, status, conditional }) => (
                      <li key={command.id}>
                        <div>
                          <b>{label(command)}</b> <code>{command.id}</code>
                        </div>
                        {status !== "blocked" && status !== "noSelection" && (
                          <span>
                            {displayShortcut(binding)} · {t(`shortcuts.scope.${command.scope}`)} ·{" "}
                            {t("shortcuts.advanced.priority")} {rule.priority} ·{" "}
                            {t(`shortcuts.advanced.${rule.propagation}`)}
                          </span>
                        )}
                        {conditional && status !== "noSelection" && (
                          <p>{t("shortcuts.preview.conditional")}</p>
                        )}
                        {status !== "accepted" && <p>{t(`shortcuts.preview.${status}`)}</p>}
                      </li>
                    ))}
                  </ol>
                )}
                {detached && focus.canDetach && <p>{t("shortcuts.preview.isolated")}</p>}
                {target !== "remote" && <p>{t("shortcuts.preview.runtime")}</p>}
              </>
            )}
          </div>
        </>
      )}
    </Disclosure>
  );
}
