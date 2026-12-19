import { ChevronDown, ChevronRight, CircleAlert, Folder, FolderOpen, RotateCw } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { IconButton } from "@/components/ui/form/Button";
import type { Listing } from "@/lib/api/types";

import { revealDirectory, SFTP_ROW_HEIGHT, type PaneId, type PaneModel } from "./model";
import { useDirectoryRows, type DirectoryRow } from "./useDirectoryRows";
import type { useSftpPageModel } from "./useSftpPageModel";
import { VirtualList } from "./virtualList";
import "./directory-tree.css";

interface Props {
  id: PaneId;
  pane: PaneModel;
  listing: Listing;
  collator: Intl.Collator;
  readBranch: ReturnType<typeof useSftpPageModel>["readBranch"];
  patch: ReturnType<typeof useSftpPageModel>["patch"];
  navigate: (path: string) => void;
  exit: () => void;
}

export function DirectoryTree({
  id,
  pane,
  listing,
  collator,
  readBranch,
  patch,
  navigate,
  exit,
}: Props) {
  const { t } = useTranslation();
  const { source, view, state } = pane;
  const tree = useMemo(
    () => state.tree ?? revealDirectory(undefined, source, listing.path),
    [state.tree, source, listing.path],
  );
  const { rows, current, retry } = useDirectoryRows({
    source,
    view,
    listing,
    collator,
    readBranch,
    ancestors: state.ancestors,
    expanded: tree.expanded,
    revision: state.treeRevision ?? 0,
    busy: state.busy,
  });
  const viewport = useRef<HTMLDivElement>(null);
  const prefix = useId();
  const items = useMemo(
    () =>
      rows.flatMap((row, index) => {
        const item = { key: row.path, row, index, status: false };
        return row.error || row.empty || row.loading
          ? [item, { ...item, key: "\0" + row.path, status: true }]
          : [item];
      }),
    [rows],
  );
  const active =
    rows.find((row) => row.path === tree.cursor) ??
    rows.find((row) => row.path === current) ??
    rows[0]!;
  const activeIndex = rows.indexOf(active);
  const itemIndex = items.findIndex((item) => item.key === active.path);

  // Keep focus in the tree while virtual rows move as siblings arrive.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !element.clientHeight) return;
    const top = itemIndex * SFTP_ROW_HEIGHT;
    const bottom = top + SFTP_ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (bottom > element.scrollTop + element.clientHeight)
      element.scrollTop = bottom - element.clientHeight;
  }, [itemIndex, active.path]);

  const focus = (path: string) => {
    viewport.current?.focus({ preventScroll: true });
    patch(id, { tree: { ...tree, cursor: path } });
  };
  const toggle = (row: DirectoryRow) => {
    viewport.current?.focus({ preventScroll: true });
    patch(id, {
      tree: {
        cursor: row.path,
        expanded: row.expanded
          ? tree.expanded.filter((path) => path !== row.path)
          : [...tree.expanded, row.path],
      },
    });
  };
  const open = (row: DirectoryRow) => {
    focus(row.path);
    if (row.path !== current && !state.busy) navigate(row.path);
  };
  const keyDown = (event: KeyboardEvent) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    )
      return;
    switch (event.key) {
      case "Home":
        focus(rows[0]!.path);
        break;
      case "End":
        focus(rows.at(-1)!.path);
        break;
      case "ArrowUp":
        focus(rows[activeIndex - 1]?.path ?? active.path);
        break;
      case "ArrowDown":
        focus(rows[activeIndex + 1]?.path ?? active.path);
        break;
      case "ArrowRight": {
        const child = rows[activeIndex + 1];
        if (!active.expanded) toggle(active);
        else if (active.error) retry(active.path);
        else if (child?.parent === active.path) focus(child.path);
        break;
      }
      case "ArrowLeft":
        if (active.expanded) toggle(active);
        else if (active.parent) focus(active.parent);
        break;
      case " ":
        toggle(active);
        break;
      case "Enter":
        open(active);
        break;
      case "Escape":
        exit();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      className="sftp-tree"
      ref={viewport}
      role="tree"
      aria-label={t("sftp.directoryTree")}
      aria-activedescendant={`${prefix}-${activeIndex}`}
      data-panel-focus={`file:${id}:tree`}
      data-panel-scroll={`file:${id}:tree`}
      tabIndex={0}
      onKeyDown={keyDown}
    >
      <VirtualList
        rows={items}
        rowHeight={SFTP_ROW_HEIGHT}
        pinnedKeys={[active.path]}
        renderRow={({ row, index, status }) => {
          const paddingLeft = Math.min(10 + (row.level - 1) * 14, 84);
          if (status)
            return (
              <div
                className="sftp-tree__status"
                role={row.error ? "alert" : "status"}
                style={{ paddingLeft }}
              >
                {row.error && <CircleAlert size={13} />}
                <span title={row.error}>
                  {row.error ?? t(row.loading ? "sftp.loading" : "sftp.noSubfolders")}
                </span>
                {row.error && (
                  <IconButton
                    label={t("common.retry")}
                    size="sm"
                    tabIndex={-1}
                    onClick={() => {
                      focus(row.path);
                      retry(row.path);
                    }}
                  >
                    <RotateCw size={13} />
                  </IconButton>
                )}
              </div>
            );
          const Chevron = row.expanded ? ChevronDown : ChevronRight;
          const Icon = row.expanded ? FolderOpen : Folder;
          return (
            <div
              className="sftp-tree__row"
              style={{ paddingLeft }}
              role="treeitem"
              id={`${prefix}-${index}`}
              aria-label={row.name}
              aria-level={row.level}
              aria-posinset={row.position}
              aria-setsize={row.count}
              aria-expanded={row.expanded}
              aria-busy={row.loading}
              aria-selected={row.path === current}
              aria-current={row.path === current ? "location" : undefined}
              data-focused={row === active || undefined}
              title={row.path}
              onClick={() => open(row)}
            >
              <IconButton
                size="sm"
                tabIndex={-1}
                label={t(row.expanded ? "sftp.collapseDirectory" : "sftp.expandDirectory", {
                  name: row.name,
                })}
                onClick={(event) => {
                  event.stopPropagation();
                  toggle(row);
                }}
              >
                <Chevron size={13} />
              </IconButton>
              <Icon className="sftp-tree__folder" size={14} aria-hidden="true" />
              <span dir="auto">{row.name}</span>
            </div>
          );
        }}
      />
    </div>
  );
}
