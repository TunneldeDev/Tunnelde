import { Funnel, Search, X } from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type Ref,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Menu, type MenuAction } from "@/components/ui/overlay/Menu";
import { IconButton } from "./Button";
import {
  clearSearchFilters,
  parseSearchQuery,
  searchFilterPrefix,
  searchText,
  toggleSearchFilter,
} from "@/lib/search/query";
import { cn } from "@/lib/text/format";
import "./searchField.css";

export interface SearchCompletionField {
  key: string;
  label: string;
  values?: readonly { value: string; label: string }[];
}

function queryParts(query: string) {
  const parts: { text: string; filter: boolean }[] = [];
  const pattern = /(^|\s)(-?@[\w-]+:(?:"(?:\\.|[^"])*"|[^\s]+))/g;
  let offset = 0;
  for (const match of query.matchAll(pattern)) {
    const start = match.index! + match[1]!.length;
    if (start > offset) parts.push({ text: query.slice(offset, start), filter: false });
    parts.push({ text: match[2]!, filter: true });
    offset = start + match[2]!.length;
  }
  if (offset < query.length) parts.push({ text: query.slice(offset), filter: false });
  return parts;
}

function lastQueryToken(query: string) {
  const match = /(?:^|\s)([^\s]*)$/.exec(query);
  return match
    ? { start: query.length - match[1]!.length, value: match[1]! }
    : { start: query.length, value: "" };
}

export interface SearchPreset {
  key: string;
  value: string;
  label: string;
  exclusive?: boolean;
  separatorBefore?: boolean;
}

export function SearchFilterMenu({
  query,
  onChange,
  presets = [],
  items,
  extraItems = [],
  filterActive = false,
  focusInput,
  label,
  disabled,
  filterKeys = [],
}: {
  query: string;
  onChange: (value: string) => void;
  presets?: readonly SearchPreset[];
  items?: MenuAction[];
  extraItems?: MenuAction[];
  filterActive?: boolean;
  focusInput?: () => void;
  label?: string;
  disabled?: boolean;
  filterKeys?: readonly string[];
}) {
  const { t } = useTranslation();
  const keys = [
    ...new Set(
      [...filterKeys, ...presets.map((preset) => preset.key)].map((key) =>
        key.replace(/^@/, "").toLowerCase(),
      ),
    ),
  ];
  const parsed = parseSearchQuery(query, keys);
  const change = (next: string) => {
    onChange(next);
    queueMicrotask(() => focusInput?.());
  };
  const actions: MenuAction[] = items ?? [
    ...presets.map((preset) => ({
      label: preset.label,
      description: `${searchFilterPrefix(preset.key)}${/[\s,"\\]/.test(preset.value) ? JSON.stringify(preset.value) : preset.value}`,
      checked: preset.value
        ? parsed.filters.some(
            (filter) =>
              !filter.exclude &&
              filter.key === preset.key.replace(/^@/, "").toLowerCase() &&
              filter.values.includes(searchText(preset.value)),
          )
        : undefined,
      checkable: preset.value ? ("checkbox" as const) : undefined,
      separatorBefore: preset.separatorBefore,
      onSelect: () => change(toggleSearchFilter(query, preset.key, preset.value, preset.exclusive)),
    })),
    ...extraItems,
    {
      label: t("searchUi.clearFilters"),
      separatorBefore: true,
      disabled: !parsed.filters.length,
      onSelect: () => change(clearSearchFilters(query, keys)),
    },
  ];
  return (
    <Menu
      disabled={disabled}
      label={label ?? t("searchUi.filters")}
      trigger={<Funnel size={14} aria-hidden="true" />}
      className={cn(
        "td-search__filter",
        (items?.some((item) => item.checked) ?? (parsed.filters.length > 0 || filterActive)) &&
          "is-active",
      )}
      menuClassName="td-search__presets"
      items={actions}
    />
  );
}

export interface SearchFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "onChange" | "value" | "size"
> {
  value: string;
  onChange: (value: string) => void;
  presets?: readonly SearchPreset[];
  filterItems?: MenuAction[];
  filterExtraItems?: MenuAction[];
  filterActive?: boolean;
  completions?: readonly SearchCompletionField[];
  inputRef?: Ref<HTMLInputElement>;
  inputClassName?: string;
  filterLabel?: string;
  clearLabel?: string;
  filterKeys?: readonly string[];
  completionQuery?: string;
  filterQuery?: string;
  onFilterChange?: (value: string) => void;
  completionNavigation?: boolean;
  completionValuesOnEmpty?: boolean;
}

/** One focus ring around icon, input and presets; native input semantics stay intact. */
export function SearchField({
  value,
  onChange,
  presets,
  filterItems,
  filterExtraItems,
  filterActive,
  completions,
  filterLabel,
  clearLabel,
  filterKeys,
  completionQuery,
  filterQuery,
  onFilterChange,
  completionNavigation = false,
  completionValuesOnEmpty = false,
  className,
  inputClassName,
  inputRef,
  ...props
}: SearchFieldProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const blurTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const completionId = useId();
  const [focused, setFocused] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [composing, setComposing] = useState(false);
  useEffect(
    () => () => {
      if (blurTimeout.current !== undefined) clearTimeout(blurTimeout.current);
    },
    [],
  );
  const completionText = completionQuery ?? value;
  const token = lastQueryToken(completionText);
  const completionOffset = value.length - completionText.length;
  const completionKeys = [
    ...new Set([...(filterKeys ?? []), ...(presets ?? []).map((item) => item.key)]),
  ];
  const presetValues = new Map<string, Map<string, string>>();
  for (const preset of presets ?? []) {
    const key = preset.key.replace(/^@/, "").toLowerCase();
    if (!preset.value || key === "tag") continue;
    const values = presetValues.get(key) ?? new Map<string, string>();
    values.set(preset.value, preset.label);
    presetValues.set(key, values);
  }
  const automaticCompletions: SearchCompletionField[] = completionKeys.map((key) => {
    const normalizedKey = key.replace(/^@/, "").toLowerCase();
    const entries = [...(presetValues.get(normalizedKey)?.entries() ?? [])];
    return {
      key: normalizedKey,
      label: t(`searchUi.${normalizedKey}`, { defaultValue: normalizedKey }),
      ...(entries.length > 0 && entries.length <= 20
        ? { values: entries.map(([completionValue, label]) => ({ value: completionValue, label })) }
        : {}),
    };
  });
  const completionFields = completions ?? automaticCompletions;
  const fieldMatch = /^-?@([\w-]*)$/i.exec(token.value);
  const valueMatch = /^-?@([\w-]+):(.*)$/i.exec(token.value);
  const valueField = valueMatch
    ? completionFields.find((field) => field.key.toLowerCase() === valueMatch[1]!.toLowerCase())
    : undefined;
  const suggestions = valueField
    ? (valueField.values ?? [])
        .filter(({ value }) => value.toLowerCase().startsWith(valueMatch![2]!.toLowerCase()))
        .map((option) => ({
          key: `${valueField.key}:${option.value}`,
          syntax: `@${valueField.key}:${option.value} `,
          label: option.label,
        }))
    : fieldMatch
      ? completionFields
          .filter((field) => field.key.toLowerCase().startsWith(fieldMatch[1]!.toLowerCase()))
          .map((field) => ({ key: field.key, syntax: `@${field.key}:`, label: field.label }))
      : !token.value && focused
        ? completionFields.flatMap((field) =>
            completionValuesOnEmpty && field.values?.length
              ? field.values.map((option) => ({
                  key: `${field.key}:${option.value}`,
                  syntax: `@${field.key}:${option.value} `,
                  label: option.label,
                }))
              : [{ key: field.key, syntax: `@${field.key}:`, label: field.label }],
          )
        : [];
  const showSuggestions = focused && suggestions.length > 0;
  const chooseSuggestion = (syntax: string) => {
    onChange(`${value.slice(0, completionOffset + token.start)}${syntax}`);
    setHighlighted(0);
    input.current?.focus();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (
      completionNavigation &&
      showSuggestions &&
      !event.nativeEvent.isComposing &&
      event.nativeEvent.keyCode !== 229
    ) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setHighlighted(
          (current) =>
            (current + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) %
            suggestions.length,
        );
        return;
      }
      if (event.key === "Enter" && suggestions[highlighted]) {
        event.preventDefault();
        event.stopPropagation();
        chooseSuggestion(suggestions[highlighted]!.syntax);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setFocused(false);
        return;
      }
    }
    props.onKeyDown?.(event);
    if (event.defaultPrevented || !showSuggestions) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted(
        (current) =>
          (current + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length,
      );
    } else if (event.key === "Enter" && suggestions[highlighted]) {
      event.preventDefault();
      chooseSuggestion(suggestions[highlighted]!.syntax);
    } else if (event.key === "Escape") {
      setFocused(false);
    }
  };
  useImperativeHandle(inputRef, () => input.current!);
  return (
    <div className={cn("td-search", className)} role="search">
      <Search size={14} aria-hidden="true" />
      <span className={cn("td-search__input-wrap", composing && "is-composing")}>
        <span className="td-search__query-display" aria-hidden="true">
          {queryParts(value).map((part, index) =>
            part.filter ? (
              <span className="td-search__query-filter" key={index}>
                {part.text}
              </span>
            ) : (
              <span key={index}>{part.text}</span>
            ),
          )}
        </span>
        <input
          {...props}
          onKeyDown={handleKeyDown}
          className={cn("td-input", inputClassName)}
          type={props.type ?? "text"}
          ref={input}
          value={value}
          aria-expanded={showSuggestions || props["aria-expanded"] || false}
          aria-controls={
            [showSuggestions ? completionId : undefined, props["aria-controls"]]
              .filter(Boolean)
              .join(" ") || undefined
          }
          aria-activedescendant={
            showSuggestions ? `${completionId}-${highlighted}` : props["aria-activedescendant"]
          }
          onFocus={(event) => {
            props.onFocus?.(event);
            if (blurTimeout.current !== undefined) clearTimeout(blurTimeout.current);
            setFocused(true);
          }}
          onBlur={(event) => {
            props.onBlur?.(event);
            blurTimeout.current = setTimeout(() => {
              blurTimeout.current = undefined;
              setFocused(false);
            }, 120);
          }}
          onCompositionStart={(event) => {
            props.onCompositionStart?.(event);
            setComposing(true);
          }}
          onCompositionEnd={(event) => {
            props.onCompositionEnd?.(event);
            setComposing(false);
          }}
          onChange={(event) => {
            onChange(event.target.value);
            setFocused(true);
            setHighlighted(0);
          }}
        />
        {showSuggestions ? (
          <div className="td-search__completions" id={completionId} role="listbox">
            {suggestions.map((suggestion, index) => (
              <button
                type="button"
                role="option"
                id={`${completionId}-${index}`}
                aria-selected={index === highlighted}
                className={index === highlighted ? "is-active" : undefined}
                key={suggestion.key}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => chooseSuggestion(suggestion.syntax)}
              >
                <span className="td-search__completion-syntax">{suggestion.syntax.trim()}</span>
                <span>{suggestion.label}</span>
              </button>
            ))}
          </div>
        ) : null}
      </span>
      {value && (
        <IconButton
          size="sm"
          label={clearLabel ?? t("searchUi.clear")}
          disabled={props.disabled || props.readOnly}
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <X size={13} />
        </IconButton>
      )}
      <SearchFilterMenu
        disabled={props.disabled || props.readOnly}
        filterKeys={filterKeys}
        label={filterLabel}
        query={filterQuery ?? value}
        onChange={onFilterChange ?? onChange}
        presets={presets}
        items={filterItems}
        extraItems={filterExtraItems}
        filterActive={filterActive}
        focusInput={() => input.current?.focus()}
      />
    </div>
  );
}
