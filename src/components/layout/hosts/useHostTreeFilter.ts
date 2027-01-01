import { useCallback } from "react";
import { usePanelViewState } from "@/lib/panels/state/viewState";

/** Search expands matches without changing the folders collapsed in the normal list. */
export function useHostTreeFilter(scope: "hosts" | "forwarding") {
  const [query, setQuery] = usePanelViewState(
    scope + ".query",
    "",
    (v): v is string => typeof v === "string",
  );
  const [collapsed, setCollapsed] = usePanelViewState<string[]>(
    scope + ".collapsed",
    [],
    (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string"),
  );
  const [searchCollapse, setSearchCollapse] = usePanelViewState(
    scope + ".searchCollapse",
    { query: "", ids: [] as string[] },
    (v): v is { query: string; ids: string[] } =>
      !!v &&
      typeof v === "object" &&
      "query" in v &&
      typeof v.query === "string" &&
      "ids" in v &&
      Array.isArray(v.ids) &&
      v.ids.every((x) => typeof x === "string"),
  );

  const searching = query.trim().length > 0;
  const onQueryChange = (value: string) => {
    setQuery(value);
    setSearchCollapse({ query: value, ids: [] });
  };
  const isGroupCollapsed = useCallback(
    (id: string) =>
      searching
        ? searchCollapse.query === query && searchCollapse.ids.includes(id)
        : collapsed.includes(id),
    [collapsed, searchCollapse, searching, query],
  );
  const toggle = (id: string) => {
    if (searching) {
      setSearchCollapse((current) => {
        const ids = new Set(current.query === query ? current.ids : []);
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        return { query, ids: [...ids] };
      });
      return;
    }
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return [...next];
    });
  };

  const expand = (id: string) => setCollapsed((current) => current.filter((item) => item !== id));
  return { query, onQueryChange, searching, isGroupCollapsed, toggle, expand };
}
