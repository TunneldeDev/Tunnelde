import { useEffect, useMemo, useRef, useState } from "react";

import { presentError } from "@/lib/api/errors";
import type { FileEntry, FsSource, Listing } from "@/lib/api/types";
import { pathCrumbs, type PathCrumb } from "@/lib/files/navigation";
import { visibleFiles, type FileViewPreferences } from "@/lib/files/view";

type Branch = { entries: FileEntry[] } | { error: string };
export type DirectoryRow = PathCrumb & {
  parent?: string;
  level: number;
  position: number;
  count: number;
  expanded: boolean;
  loading?: boolean;
  empty?: boolean;
  error?: string;
};

interface Options {
  source: FsSource;
  listing: Listing;
  ancestors: Listing[];
  view: FileViewPreferences;
  collator: Intl.Collator;
  expanded: string[];
  revision: number;
  busy: boolean;
  readBranch: (source: FsSource, path: string) => Promise<Listing>;
}

// Build only the visible branches. A known path stays reachable even if an
// ancestor is hidden, unreadable or still loading its siblings.
function directoryRows(
  {
    source,
    listing,
    ancestors,
    view,
    collator,
    expanded,
  }: Omit<Options, "revision" | "busy" | "readBranch">,
  branches: Map<string, Branch>,
) {
  const crumbs = pathCrumbs(listing.path, source);
  const current = crumbs.at(-1)!.path;
  const next = new Map(crumbs.map((crumb, i) => [crumb.path, crumbs[i + 1]]));
  const open = new Set(expanded);
  // Only column view refreshes its retained ancestor listings.
  const known = new Map(
    view.filesLayout === "columns" ? ancestors.map((item) => [item.path, item]) : [],
  );
  known.set(current, listing);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const visit = (items: PathCrumb[], level: number, parent?: string) => {
    items.forEach(({ name, path }, index) => {
      if (seen.has(path)) return;
      seen.add(path);
      const row: DirectoryRow = {
        name,
        path,
        parent,
        level,
        position: index + 1,
        count: items.length,
        expanded: open.has(path),
      };
      rows.push(row);
      if (!row.expanded) return;
      const branch = known.get(path) ?? branches.get(path);
      const child = next.get(path);
      if (!branch) row.loading = true;
      else if ("error" in branch) row.error = branch.error;
      const folders: PathCrumb[] =
        branch && "entries" in branch
          ? visibleFiles(branch.entries, view, collator, [], { query: "", kind: "folders" })
          : [];
      if (child && !folders.some((folder) => folder.path === child.path)) folders.unshift(child);
      row.empty = !row.loading && !row.error && !folders.length;
      visit(folders, level + 1, path);
    });
  };
  visit([crumbs[0]!], 1);
  return { rows, current };
}

export function useDirectoryRows(options: Options) {
  const { source, listing, ancestors, view, collator, expanded, revision, busy, readBranch } =
    options;
  const [cache, setCache] = useState(() => ({ revision, branches: new Map<string, Branch>() }));
  if (cache.revision !== revision) setCache({ revision, branches: new Map() });
  const { rows, current } = useMemo(
    () => directoryRows({ source, listing, ancestors, view, collator, expanded }, cache.branches),
    [source, listing, ancestors, view, collator, expanded, cache.branches],
  );

  // Keep expansion reads out of the navigation history and the movable view
  // snapshot. Retain the slots until the actual list promises have settled.
  const running = useRef(new Set<string>());
  useEffect(() => {
    if (busy) return;
    for (const row of rows) {
      if (running.current.size >= 2) break;
      if (!row.loading || running.current.has(row.path)) continue;
      const path = row.path;
      running.current.add(path);
      const settle = (result: Branch) => {
        running.current.delete(path);
        setCache((previous) => {
          const branches = new Map(previous.branches);
          if (previous.revision === revision) branches.set(path, result);
          return { ...previous, branches };
        });
      };
      void readBranch(source, path).then(
        (value) => settle({ entries: value.entries.filter((entry) => entry.isDir) }),
        (error) => settle({ error: presentError(error) }),
      );
    }
  }, [rows, revision, source, busy, readBranch]);

  const retry = (path: string) => {
    setCache((previous) => {
      const branches = new Map(previous.branches);
      branches.delete(path);
      return { ...previous, branches };
    });
  };
  return { rows, current, retry };
}
