import { matchesSearch, searchText, type SearchQuery } from "@/lib/search/query";
import type { QuickAccessMode } from "./query";
import { fileSearchFields, type QuickAccessResult } from "./model";

export function filterQuickAccessResults(
  commands: QuickAccessResult[],
  parsedQuery: SearchQuery,
  mode: QuickAccessMode,
) {
  const query = mode === "content" ? { ...parsedQuery, text: [] } : parsedQuery;
  if (!query.text.length && !query.filters.length) return commands;
  const results = commands.filter((command) => {
    const text = `${command.title} ${command.detail ?? ""} ${command.id}`;
    return matchesSearch(
      query,
      command.searchText ? `${text}\n${command.title} ${command.searchText} ${command.id}` : text,
      {
        id: command.id,
        ...((mode === "files" || mode === "content") &&
          fileSearchFields(command.filePath ?? "", command.fileName ?? "")),
        name: (value) => searchText(command.fileName ?? command.title).includes(value),
        ...command.fields,
      },
    );
  });
  // Exact command titles keep Enter predictable when a longer command shares its words.
  const title = searchText(parsedQuery.text.join(" "));
  if (mode === "commands" && title)
    results.sort(
      (a, b) => Number(searchText(b.title) === title) - Number(searchText(a.title) === title),
    );
  return results;
}
