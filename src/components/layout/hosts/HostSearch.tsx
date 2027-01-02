import { HOST_SEARCH_FIELDS } from "@/lib/search/definitions";
import type { SearchFieldDefinition } from "@/lib/search/query";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SearchField } from "@/components/ui/form/SearchField";

export function HostSearch({
  query,
  onChange,
  fields = HOST_SEARCH_FIELDS,
  placeholder,
  hint,
}: {
  query: string;
  onChange: (query: string) => void;
  fields?: readonly SearchFieldDefinition[];
  placeholder?: string;
  hint?: string;
}) {
  const { t } = useTranslation();
  const hintId = useId();
  return (
    <div className="host-search">
      <SearchField
        className="sidebar__filter"
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        value={query}
        placeholder={placeholder ?? t("sidebar.searchPlaceholder")}
        aria-label={t("sidebar.search")}
        aria-describedby={hintId}
        clearLabel={t("sidebar.clearSearch")}
        completionNavigation
        spellCheck={false}
        onChange={onChange}
        fields={fields}
      />
      <span id={hintId} className="sr-only">
        {hint ?? t("sidebar.searchHint")}
      </span>
    </div>
  );
}
