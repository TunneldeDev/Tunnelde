import { HOST_SEARCH_FIELDS } from "@/lib/search/definitions";
import type { Host } from "@/lib/api/types";
import {
  matchesSearch,
  matchesSearchNumberPrefix,
  parseSearchQuery,
  searchFilterCompletion,
  searchText,
  type SearchFields,
  type SearchQuery,
} from "@/lib/search/query";

export interface HostQuery extends SearchQuery {
  tags: string[];
  favorite: boolean;
}

/** Keep quoted tags together, including an unfinished quote while the user types. */
export function parseHostQuery(query: string): HostQuery {
  const parsed = parseSearchQuery(query, HOST_SEARCH_FIELDS);
  return {
    ...parsed,
    tags: parsed.filters
      .filter((filter) => filter.key === "tag" && !filter.exclude)
      .flatMap((filter) => filter.values),
    favorite: parsed.filters.some(
      (filter) => filter.key === "is" && !filter.exclude && filter.values.includes("favorite"),
    ),
  };
}

export function matchesHostQuery(host: Host, query: HostQuery): boolean {
  const haystack = [
    host.name,
    host.host,
    host.username,
    host.source?.label ?? "",
    host.source?.pluginName ?? "",
    host.protocol ?? "ssh",
    ...host.tags,
  ]
    .join("\n")
    .toLocaleLowerCase();
  return matchesSearch(query, haystack, hostSearchFields(host));
}

export function hostSearchFields(host: Host): SearchFields {
  return {
    tag: host.tags.map((tag) => tag.toLocaleLowerCase()),
    is: [...(host.favorite ? ["favorite"] : []), host.source ? "discovered" : "saved"],
    source: host.source ? [host.source.id, host.source.label] : [],
    plugin: host.source?.pluginId,
    name: (value) => searchText(host.name).includes(value),
    host: (value) => searchText(host.host).includes(value),
    user: host.username,
    port: (value) => host.protocol !== "serial" && matchesSearchNumberPrefix(host.port, value),
    protocol: [host.protocol ?? "ssh"],
  };
}

export function tagCompletion(query: string): { start: number; value: string } | null {
  return searchFilterCompletion(query, "tag");
}

export function completeHostTag(query: string, tag: string): string {
  const completion = tagCompletion(query);
  const prefix = completion ? query.slice(0, completion.start) : query.trimEnd();
  const value = /[\s,"\\]/.test(tag) ? JSON.stringify(tag) : tag;
  return `${prefix}${prefix && !/\s$/.test(prefix) ? " " : ""}@tag:${value} `;
}
