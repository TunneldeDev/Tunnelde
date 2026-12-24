import { PROCESS_SEARCH_FIELDS } from "@/lib/search/definitions";
import type { RemoteProcess } from "@/lib/api/types";
import type { FrontendProcessSort } from "@/lib/extensions/contracts/monitor/processes/query";
import {
  matchesSearch,
  matchesSearchNumber,
  matchesSearchNumberPrefix,
  parseSearchQuery,
} from "@/lib/search/query";

import { knownProcessMetric } from "@/lib/monitor/processes/model";

export function queryProcesses(
  items: readonly RemoteProcess[],
  query: string,
  sort: FrontendProcessSort,
  language?: string,
): RemoteProcess[] {
  const search = parseSearchQuery(query, PROCESS_SEARCH_FIELDS);
  // Reuse one numeric-aware comparator across the entire sample, not one per pair.
  const compareText =
    sort.key === "name" || sort.key === "userName"
      ? new Intl.Collator(language, { numeric: true }).compare
      : null;
  return items
    .filter((process) =>
      matchesSearch(
        search,
        [
          process.name,
          process.pid,
          process.userName,
          process.groupName,
          process.uid,
          process.gid,
          ...(process.listeners ?? []).flatMap((listener) => [
            listener.protocol,
            listener.address,
            listener.port,
          ]),
        ].join(" "),
        {
          port: (value) =>
            (process.listeners ?? []).some((listener) =>
              matchesSearchNumberPrefix(listener.port, value),
            ),
          protocol: (process.listeners ?? []).map((listener) => listener.protocol),
          name: (value) => process.name.toLocaleLowerCase().includes(value),
          pid: (value) => matchesSearchNumber(process.pid, value),
          user: [process.userName, process.uid],
          group: [process.groupName, process.gid],
          cpu: (value) =>
            matchesSearchNumber(
              knownProcessMetric(process.cpuTotal) ? process.cpuTotal : undefined,
              value,
            ),
          memory: (value) =>
            matchesSearchNumber(knownProcessMetric(process.rss) ? process.rss : undefined, value),
        },
      ),
    )
    .sort((left, right) => {
      const a = left[sort.key],
        b = right[sort.key];
      const validA = compareText ? a != null : knownProcessMetric(a);
      const validB = compareText ? b != null : knownProcessMetric(b);
      if (!validA && !validB) return left.pid - right.pid;
      if (!validA) return 1;
      if (!validB) return -1;
      const difference = compareText ? compareText(String(a), String(b)) : Number(a) - Number(b);
      return (sort.descending ? -difference : difference) || left.pid - right.pid;
    });
}
