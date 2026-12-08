import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SearchField } from "@/components/ui/form/SearchField";

export function HostSearch({
  query,
  tags,
  onChange,
}: {
  query: string;
  tags: string[];
  onChange: (query: string) => void;
}) {
  const { t } = useTranslation();
  const hintId = useId();
  const tagValues = [...new Set(tags)].map((value) => ({ value, label: value }));
  return (
    <div className="host-search">
      <SearchField
        className="sidebar__filter"
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        value={query}
        placeholder={t("sidebar.searchPlaceholder")}
        aria-label={t("sidebar.search")}
        aria-describedby={hintId}
        clearLabel={t("sidebar.clearSearch")}
        completionNavigation
        completionValuesOnEmpty
        completions={[{ key: "tag", label: t("searchUi.tag"), values: tagValues }]}
        spellCheck={false}
        onChange={onChange}
        filterKeys={["tag", "is", "name", "host", "user", "port", "source", "plugin"]}
        presets={[
          { key: "is", value: "favorite", label: t("searchUi.favorite") },
          { key: "is", value: "discovered", label: t("hostSources.discovered") },
          { key: "source", value: "", label: t("hostSources.source") },
          { key: "plugin", value: "", label: t("searchUi.plugin") },
          { key: "name", value: "", label: t("searchUi.name") },
          { key: "host", value: "", label: t("searchUi.host") },
          { key: "user", value: "", label: t("searchUi.user") },
          { key: "port", value: "22", label: "SSH · 22" },
        ]}
      />
      <span id={hintId} className="sr-only">
        {t("sidebar.searchHint")}
      </span>
    </div>
  );
}
