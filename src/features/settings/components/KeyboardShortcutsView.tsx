import { SHORTCUT_SEARCH_FIELDS } from "@/lib/search/definitions";
import { Eye, Keyboard, Pencil, Plus, RotateCcw, Settings2, X } from "lucide-react";
import { ShortcutInspector } from "./ShortcutInspector";
import { ShortcutSearchToolbar } from "./ShortcutSearchToolbar";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ParseKeys } from "i18next";
import { Button, IconButton } from "@/components/ui/form/Button";
import { Switch } from "@/components/ui/form/Field";
import { Select } from "@/components/ui/form/Select";
import { ShortcutAdvancedDialog } from "../keyboard/ShortcutAdvancedDialog";
import { indexShortcutRows } from "../data/shortcutRows";
import { shortcutRule } from "@/lib/keyboard/rules";
import { Input } from "@/components/ui/form/Field";
import {
  parseShortcutQuery,
  recordShortcutQuery,
  toggleShortcutFilter,
  type ShortcutFilterKey,
} from "@/lib/keyboard/query";
import {
  bindingsFor,
  displayShortcut,
  recordShortcut,
  type ShortcutCommand,
} from "@/lib/keyboard/registry";
import "@/features/settings/keyboard/shortcuts.css";

import type { ShortcutRules } from "@/lib/keyboard/rules";
import type { ConfirmOptions } from "@/store/ui/dialogs";
import type { SettingsControlState } from "./controlState";
import type { ShortcutSettingsChange } from "../data/shortcutMutations";
export interface KeyboardShortcutsData {
  definitions: ShortcutCommand[];
  plugins: { id: string; name: string }[];
  overrides: Record<string, string[]>;
  rules: ShortcutRules;
  showDetails: boolean;
  saving: boolean;
  query: string;
  queryRequest: number;
}
export interface KeyboardShortcutsServices {
  useData(): KeyboardShortcutsData;
  useViewState: SettingsControlState;
  useBusyGuard(busy: boolean): void;
  setQuery(value: string, request: number): void;
  change(change: ShortcutSettingsChange): Promise<boolean>;
  confirm(options: ConfirmOptions): void;
}
export function KeyboardShortcutsView({ services }: { services: KeyboardShortcutsServices }) {
  const { t } = useTranslation();
  const {
    definitions,
    overrides,
    rules,
    showDetails,
    saving,
    query: ownerQuery,
    queryRequest,
  } = services.useData();
  const { useViewState, useBusyGuard } = services;
  // The satellite receives query publications asynchronously. Only an explicit
  // open/review request can replace a newer local query, not an old echo.
  const [queryDraft, setQueryDraft] = useViewState<{ request: number; value: string }>(
    "settings:shortcuts:query",
    { request: queryRequest, value: ownerQuery },
  );
  const query = queryDraft.request === queryRequest ? queryDraft.value : ownerQuery;
  const inspector = useRef<HTMLDivElement>(null);
  const [previewOpen, setPreviewOpen] = useViewState("settings:shortcuts:preview", false);
  const [previewKey, setPreviewKey] = useViewState<{ binding: string; request: number } | null>(
    "settings:shortcuts:previewKey",
    null,
  );
  const selectPreview = (binding: string) => setPreviewKey({ binding, request: queryRequest });
  const setQuery = (value: string) => {
    setPreviewKey(null);
    if (value === query) return;
    setQueryDraft({ request: queryRequest, value });
    services.setQuery(value, queryRequest);
  };
  const [advancedId, setAdvanced] = useViewState<string | null>(
    "settings:shortcuts:advanced",
    null,
  );
  const advanced = definitions.find((item) => item.id === advancedId);
  const [sort, setSort] = useViewState("settings:shortcuts:sort", "default");
  const [working, setWorking] = useState(false);
  useBusyGuard(working || saving);
  const change = async (command: ShortcutSettingsChange) => {
    if (working || saving) return false;
    setWorking(true);
    try {
      return await services.change(command);
    } finally {
      setWorking(false);
    }
  };
  const input = useRef<HTMLInputElement>(null);
  const [focusRequest, requestSearchFocus] = useState(0);
  useLayoutEffect(() => {
    if (focusRequest) input.current?.focus();
  }, [focusRequest]);
  const hintId = useId();
  const filters = parseShortcutQuery(query);
  const modifiedOnly = filters.states.has("modified");
  const toggleFilter = (key: ShortcutFilterKey, value: string) => {
    setQuery(toggleShortcutFilter(query, key, value));
    requestSearchFocus((request) => request + 1);
  };
  const [recordRequest, setRecordRequest] = useState<number | null>(null);
  const recording = recordRequest === queryRequest;
  const [recordedPress, setRecordedPress] = useState<string | null>(null);
  const [editing, setEditing] = useViewState<{ id: string; index: number } | null>(
    "settings:shortcuts:editing",
    null,
  );
  const [draft, setDraft] = useViewState("settings:shortcuts:draft", "");
  const label = (item: ShortcutCommand) =>
    item.title ?? t(item.label as ParseKeys, { number: item.id.slice(-1) });
  const { rows, findConflict, matches } = useMemo(
    () => indexShortcutRows(definitions, overrides, rules),
    [definitions, overrides, rules],
  );
  const conflictSearch = filters.states.has("conflict");
  const filtered = useMemo(() => {
    const results = rows.filter((row) => {
      if (!query) return true;
      if (conflictSearch && !row.conflicts.size) return false;
      const { item, keys } = row;
      const text = [
        item.title ?? t(item.label as ParseKeys, { number: item.id.slice(-1) }),
        item.id,
        t(`shortcuts.scope.${item.scope}` as ParseKeys),
        ...keys.map((key) => displayShortcut(key)),
      ].join(" ");
      return matches(row, query, text, conflictSearch);
    });
    return sort === "priority" ? results.sort((a, b) => b.priority - a.priority) : results;
  }, [query, conflictSearch, sort, t, rows, matches]);
  const recordingCommand = editing && draft && definitions.find((item) => item.id === editing.id);
  const conflict = recordingCommand && findConflict(recordingCommand, draft);
  const resetOne = async (id: string) => {
    if (await change({ kind: "reset", id })) setEditing(null);
  };
  const begin = (id: string, index: number) => {
    setEditing({ id, index });
    setDraft("");
  };
  const save = async () => {
    if (!editing || !draft) return;
    const previous =
      bindingsFor(editing.id, overrides, undefined, definitions)[editing.index] ?? null;
    if (await change({ kind: "bind", id: editing.id, previous, binding: draft })) setEditing(null);
  };
  return (
    <section className="shortcuts" aria-label={t("shortcuts.title" as ParseKeys)}>
      <p className="shortcuts__hint">{t("shortcuts.hint" as ParseKeys)}</p>
      <ShortcutSearchToolbar
        key={queryRequest}
        className="shortcuts__toolbar"
        inputRef={input}
        data-shortcut-recorder={previewOpen || recordedPress ? "" : undefined}
        onKeyDown={(event) => {
          if (recordedPress === (event.code || event.key) && event.repeat) event.preventDefault();
        }}
        onKeyUp={({ code, key }) => {
          if (recordedPress === (code || key)) setRecordedPress(null);
        }}
        onBlur={() => setRecordedPress(null)}
        value={query}
        onChange={setQuery}
        placeholder={t("shortcuts.search" as ParseKeys)}
        aria-label={t("shortcuts.search" as ParseKeys)}
        aria-describedby={hintId}
        fields={SHORTCUT_SEARCH_FIELDS}
        filterLabel={t("shortcuts.filters.title")}
        actions={
          <>
            <Button
              size="sm"
              variant={recording ? "primary" : "secondary"}
              leading={<Keyboard size={14} />}
              aria-pressed={recording}
              aria-describedby={hintId}
              data-shortcut-recorder
              onClick={(event) => {
                setRecordRequest(recording ? null : queryRequest);
                if (!recording) event.currentTarget.focus();
              }}
              onBlur={() => setRecordRequest(null)}
              onKeyDown={(event) => {
                if (!recording) return;
                const key = event.nativeEvent;
                if (key.isComposing || key.keyCode === 229 || key.getModifierState("AltGraph"))
                  return;
                if (key.key === "Tab" && !key.ctrlKey && !key.metaKey && !key.altKey) {
                  setRecordRequest(null);
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                if (key.repeat) return;
                if (key.key !== "Escape") {
                  const binding = recordShortcut(key);
                  if (!binding) return;
                  setQuery(recordShortcutQuery(query, displayShortcut(binding)));
                  // Focus returns to search before keyup. Keep auto-repeat out of the dispatcher.
                  setRecordedPress(key.code || key.key);
                }
                setRecordRequest(null);
                requestSearchFocus((request) => request + 1);
              }}
            >
              {t("shortcuts.searchRecord")}
            </Button>
            <label className="settings-modified-filter">
              <input
                type="checkbox"
                checked={modifiedOnly}
                onChange={() => toggleFilter("is", "modified")}
              />
              {t("shortcuts.modified" as ParseKeys)}
            </label>
            <Button
              size="sm"
              disabled={
                saving || working || (!Object.keys(overrides).length && !Object.keys(rules).length)
              }
              leading={<RotateCcw size={13} />}
              onClick={() =>
                services.confirm({
                  title: t("shortcuts.resetAll" as ParseKeys),
                  body: t("shortcuts.resetBody" as ParseKeys),
                  confirmLabel: t("common.reset" as ParseKeys),
                  onConfirm: () => {
                    setEditing(null);
                    void change({ kind: "reset", id: null });
                  },
                })
              }
            >
              {t("shortcuts.resetAll" as ParseKeys)}
            </Button>
          </>
        }
      />
      <div className="shortcuts__options">
        <label className="shortcuts__details-toggle">
          <Switch
            checked={showDetails}
            onChange={(value) => void change({ kind: "details", value })}
            label={t("shortcuts.advanced.show")}
          />
          <span>{t("shortcuts.advanced.show")}</span>
        </label>
        <Select
          value={sort}
          onChange={setSort}
          label={t("shortcuts.advanced.sort")}
          options={[
            { value: "default", label: t("shortcuts.advanced.sortDefault") },
            { value: "priority", label: t("shortcuts.advanced.sortPriority") },
          ]}
        />
      </div>
      <p className="shortcuts__filter-hint" id={hintId} aria-live="polite">
        {t(recording ? "shortcuts.searchRecordHint" : "shortcuts.filters.hint")}
      </p>
      <div ref={inspector}>
        <ShortcutInspector
          open={previewOpen}
          setOpen={setPreviewOpen}
          selected={previewKey?.request === queryRequest ? previewKey.binding : null}
          select={selectPreview}
          search={filters.key ?? filters.text}
          rows={filtered}
          label={label}
          useViewState={useViewState}
          definitions={definitions}
          overrides={overrides}
          rules={rules}
        />
      </div>
      <div className="shortcuts__list" role="list" aria-label={t("shortcuts.title" as ParseKeys)}>
        {filtered.length === 0 && (
          <p className="shortcuts__hint">{t("shortcuts.empty" as ParseKeys)}</p>
        )}
        {filtered.map(({ item, keys, conflicts }) => {
          const active = editing?.id === item.id;
          return (
            <div className="shortcuts__row" role="listitem" key={item.id}>
              <div className="shortcuts__command">
                <strong>{label(item)}</strong>
                <code>{item.id}</code>
                <span>
                  {t(`shortcuts.scope.${item.scope}` as ParseKeys)}
                  {(Object.hasOwn(overrides, item.id) || Object.hasOwn(rules, item.id)) &&
                    ` · ${t("shortcuts.modified" as ParseKeys)}`}
                </span>
              </div>
              <div className="shortcuts__bindings">
                {keys.map((key, index) => (
                  <div
                    className={`shortcuts__binding${conflicts.has(key) ? " is-conflict" : ""}`}
                    key={key}
                    title={conflicts.has(key) ? t("shortcuts.conflictTitle") : undefined}
                  >
                    <button
                      type="button"
                      className="shortcuts__key"
                      aria-label={`${t("common.edit" as ParseKeys)}: ${label(item)} ${displayShortcut(key)}`}
                      onClick={() => begin(item.id, index)}
                    >
                      <kbd>{displayShortcut(key)}</kbd>
                      <Pencil size={11} aria-hidden="true" />
                    </button>
                    <IconButton
                      size="sm"
                      data-shortcut-recorder
                      label={[t("shortcuts.preview.title"), label(item), displayShortcut(key)].join(
                        " · ",
                      )}
                      onClick={() => {
                        selectPreview(key);
                        setPreviewOpen(true);
                        inspector.current?.querySelector("summary")?.focus({ preventScroll: true });
                        inspector.current?.scrollIntoView?.({ block: "start" });
                      }}
                    >
                      <Eye size={12} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      label={`${t("common.delete")}: ${label(item)} ${displayShortcut(key)}`}
                      disabled={saving || working}
                      onClick={() => {
                        void change({ kind: "remove", id: item.id, binding: key }).then((ok) => {
                          if (ok) setEditing(null);
                        });
                      }}
                    >
                      <X size={11} />
                    </IconButton>
                  </div>
                ))}
                {!keys.length && (
                  <span className="shortcuts__unassigned">
                    {t("shortcuts.unassigned" as ParseKeys)}
                  </span>
                )}
                {keys.length < 4 && (
                  <IconButton
                    size="sm"
                    disabled={saving || working}
                    label={`${t("shortcuts.add" as ParseKeys)}: ${label(item)}`}
                    onClick={() => begin(item.id, keys.length)}
                  >
                    <Plus size={13} />
                  </IconButton>
                )}
              </div>
              <div className="shortcuts__actions">
                <IconButton
                  size="sm"
                  label={`${t("shortcuts.advanced.title")}: ${label(item)}`}
                  onClick={() => setAdvanced(item.id)}
                >
                  <Settings2 size={14} />
                </IconButton>
                <IconButton
                  size="sm"
                  label={`${t("common.reset" as ParseKeys)}: ${label(item)}`}
                  disabled={
                    saving ||
                    working ||
                    (!Object.hasOwn(overrides, item.id) && !Object.hasOwn(rules, item.id))
                  }
                  onClick={() => resetOne(item.id)}
                >
                  <RotateCcw size={13} />
                </IconButton>
              </div>
              {showDetails && keys.length > 0 && (
                <p className="shortcuts__details">
                  {keys
                    .map((key) => {
                      const rule = shortcutRule(item, key, rules);
                      return `${displayShortcut(key)} · ${t("shortcuts.advanced.priority")} ${rule.priority} · ${t(`shortcuts.advanced.${rule.propagation}`)}`;
                    })
                    .join(" / ")}
                </p>
              )}
              {active && (
                <div className="shortcuts__recorder">
                  <Keyboard size={15} aria-hidden="true" />
                  <Input
                    autoFocus
                    readOnly
                    data-shortcut-recorder
                    aria-label={t("shortcuts.record" as ParseKeys)}
                    value={draft ? displayShortcut(draft) : ""}
                    placeholder={t("shortcuts.record" as ParseKeys)}
                    onKeyDown={(event) => {
                      if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey)
                        return;
                      event.preventDefault();
                      event.stopPropagation();
                      if (event.key === "Escape") {
                        setEditing(null);
                        return;
                      }
                      const value = recordShortcut(event.nativeEvent);
                      if (value) setDraft(value);
                    }}
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!draft || saving || working}
                    onClick={save}
                  >
                    {t("common.save" as ParseKeys)}
                  </Button>
                  <Button size="sm" onClick={() => setEditing(null)}>
                    {t("common.cancel" as ParseKeys)}
                  </Button>
                  <p role={conflict ? "alert" : "status"}>
                    {conflict
                      ? t("shortcuts.conflict" as ParseKeys, { command: label(conflict) })
                      : t("shortcuts.recordHint" as ParseKeys)}
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {advanced && (
        <ShortcutAdvancedDialog
          key={advanced.id}
          command={advanced}
          label={label(advanced)}
          bindings={bindingsFor(advanced.id, overrides, undefined, definitions)}
          rules={rules}
          saving={saving || working}
          onClose={() => setAdvanced(null)}
          useViewState={useViewState}
          onSave={(value) => change({ kind: "rules", id: advanced.id, value })}
        />
      )}
    </section>
  );
}
