import { Funnel, Search, X } from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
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
  searchQueryParts,
  searchQueryTokens,
  searchText,
  type SearchFieldDefinition,
  toggleSearchFilter,
} from "@/lib/search/query";
import { cn } from "@/lib/text/format";
import "./searchField.css";

export interface SearchCompletionField {
  key: string;
  label: string;
  values?: readonly { value: string; label: string }[];
}

function lastQueryToken(query: string) {
  const token = searchQueryTokens(query).at(-1);
  return token && query.endsWith(token.value) ? token : { start: query.length, value: "" };
}

/** Adapter for the published UI SDK's original search props. Built-ins use fields. */
function legacyFields(
  keys: readonly string[] = [],
  presets: readonly SearchPreset[] = [],
  completions: readonly SearchCompletionField[] = [],
): SearchCompletionField[] {
  return [
    ...new Set([
      ...keys,
      ...presets.map((item) => item.key),
      ...completions.map((item) => item.key),
    ]),
  ].map((rawKey) => {
    const key = rawKey.replace(/^@/, "").toLowerCase();
    const completion = completions.find((item) => item.key === key);
    return {
      key,
      label: completion?.label ?? `searchUi.${key}`,
      values:
        completion?.values ??
        presets
          .filter((item) => item.key.replace(/^@/, "") === key && item.value)
          .map((item) => ({ value: item.value, label: item.label })),
    };
  });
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
  fields = [],
  presets,
  items,
  extraItems = [],
  filterActive = false,
  focusInput,
  label,
  disabled,
}: {
  query: string;
  onChange: (value: string) => void;
  fields?: readonly SearchFieldDefinition[];
  presets?: readonly SearchPreset[];
  items?: MenuAction[];
  extraItems?: MenuAction[];
  filterActive?: boolean;
  focusInput?: () => void;
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const effectiveFields = fields.length
    ? fields
    : (presets?.map((preset) => ({ key: preset.key })) ?? []);
  const parsed = parseSearchQuery(query, effectiveFields);
  const change = (next: string) => {
    onChange(next);
    queueMicrotask(() => focusInput?.());
  };
  const actions: MenuAction[] = items ?? [
    ...(presets?.length
      ? presets.map((preset) => ({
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
          onSelect: () =>
            change(toggleSearchFilter(query, preset.key, preset.value, preset.exclusive)),
        }))
      : fields.map((field) => ({
          label: t(field.label ?? `searchUi.${field.key}`, { defaultValue: field.key }),
          description: searchFilterPrefix(field.key),
          onSelect: () => change(toggleSearchFilter(query, field.key, "")),
        }))),
    ...extraItems,
    {
      label: t("searchUi.clearFilters"),
      separatorBefore: true,
      disabled: !parsed.filters.length,
      onSelect: () => change(clearSearchFilters(query, effectiveFields)),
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
  fields?: readonly SearchFieldDefinition[];
  presets?: readonly SearchPreset[];
  filterItems?: MenuAction[];
  filterExtraItems?: MenuAction[];
  filterActive?: boolean;
  completions?: readonly SearchCompletionField[];
  inputRef?: Ref<HTMLInputElement>;
  inputClassName?: string;
  filterLabel?: string;
  clearLabel?: string;
  hideFilterMenu?: boolean;
  filterKeys?: readonly string[];
  completionQuery?: string;
  filterQuery?: string;
  onFilterChange?: (value: string) => void;
  completionNavigation?: boolean;
}

/** One focus ring around icon, input and presets; native input semantics stay intact. */
export function SearchField({
  value,
  onChange,
  fields,
  presets,
  filterItems,
  filterExtraItems,
  filterActive,
  completions,
  filterLabel,
  clearLabel,
  hideFilterMenu = false,
  filterKeys,
  completionQuery,
  filterQuery,
  onFilterChange,
  completionNavigation = false,
  className,
  inputClassName,
  inputRef,
  ...props
}: SearchFieldProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const display = useRef<HTMLSpanElement>(null);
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
  const definitions = fields ?? legacyFields(filterKeys, presets, completions);
  const parts =
    !composing && completionText.includes("@") ? searchQueryParts(completionText, definitions) : [];
  const showHighlights = parts.some((part) => part.filter);
  // The browser can move the caret without changing the value (Home, End or selection).
  // Re-sync when highlighting first appears, including after native IME composition.
  useLayoutEffect(() => {
    if (showHighlights && input.current && display.current)
      display.current.scrollLeft = input.current.scrollLeft;
  }, [showHighlights, value]);
  const completionFields = definitions.map((field) => ({
    ...field,
    label: t(field.label ?? `searchUi.${field.key}`, { defaultValue: field.key }),
    values:
      field.key !== "tag" && (field.values?.length ?? 0) <= 20
        ? field.values?.map((option) => ({
            value: option.value,
            label: t(option.label ?? option.value, { defaultValue: option.value }),
          }))
        : undefined,
  }));
  const exclusion = token.value.startsWith("-") ? "-" : "";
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
          syntax: `${exclusion}@${valueField.key}:${/[\s,"\\]/.test(option.value) ? JSON.stringify(option.value) : option.value} `,
          label: option.label,
        }))
    : fieldMatch
      ? completionFields
          .filter((field) => field.key.toLowerCase().startsWith(fieldMatch[1]!.toLowerCase()))
          .map((field) => ({
            key: field.key,
            syntax: `${exclusion}@${field.key}:`,
            label: field.label,
          }))
      : [];
  const showSuggestions =
    focused && !composing && !props.disabled && !props.readOnly && suggestions.length > 0;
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
      <span className="td-search__input-wrap">
        <span
          className="td-search__query-display"
          aria-hidden="true"
          hidden={!showHighlights}
          ref={display}
        >
          {showHighlights && value.slice(0, completionOffset)}
          {showHighlights &&
            parts.map((part, index) =>
              part.filter ? (
                <span className="td-search__query-value" key={index}>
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
          onScroll={(event) => {
            if (showHighlights && display.current)
              display.current.scrollLeft = event.currentTarget.scrollLeft;
            props.onScroll?.(event);
          }}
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
      {!hideFilterMenu ? (
        <SearchFilterMenu
          disabled={props.disabled || props.readOnly}
          fields={definitions}
          presets={fields ? undefined : presets}
          label={filterLabel}
          query={filterQuery ?? value}
          onChange={onFilterChange ?? onChange}
          items={filterItems}
          extraItems={filterExtraItems}
          filterActive={filterActive}
          focusInput={() => input.current?.focus()}
        />
      ) : null}
    </div>
  );
}
