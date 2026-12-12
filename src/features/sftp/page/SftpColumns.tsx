import { fitFileColumn } from "@/lib/files/columnWidth";
import { sameSource } from "@/lib/files/dnd";
import {
  DEFAULT_COLUMN_WIDTHS,
  FILE_COLUMNS,
  type FileColumn,
  type FileViewPreferences,
} from "@/lib/files/view";
import { ArrowUp } from "lucide-react";
import { columnLayout } from "./model";
import type { SftpPaneProps } from "./SftpPane";
export function SftpColumns({ id, model }: Pick<SftpPaneProps, "id" | "model">) {
  const { t, panes, panesRef, updateView, beginColumnResize, columnReorder } = model;
  const { source, view } = panes[id];
  const { columns } = columnLayout(view);
  const columnIndex = (column: FileColumn) => {
    const index = columns.indexOf(column);
    if (index < 0) return 0;
    return 1 + index + (columns.indexOf("name") < index ? 1 : 0);
  };
  const resizeColumn = (column: FileColumn, event: React.PointerEvent<HTMLElement>) => {
    const origin = event.clientX;
    const start = view.filesColumnWidths?.[column] ?? DEFAULT_COLUMN_WIDTHS[column];
    const pane = event.currentTarget.closest<HTMLElement>(".sftp-pane");
    const handle = event.currentTarget;
    let width = start;
    const preview = (next: FileViewPreferences) => {
      const layout = columnLayout(next);
      pane?.style.setProperty("--sftp-columns", layout.grid);
      pane?.style.setProperty("--sftp-min-width", layout.minimum);
      handle.setAttribute(
        "aria-valuenow",
        String(next.filesColumnWidths?.[column] ?? DEFAULT_COLUMN_WIDTHS[column]),
      );
    };
    const move = (next: PointerEvent) => {
      const current = panesRef.current[id];
      if (!Number.isFinite(next.clientX) || !sameSource(current.source, source)) return;
      width = Math.max(56, Math.min(1000, Math.round(start + next.clientX - origin)));
      preview({
        ...current.view,
        filesColumnWidths: { ...current.view.filesColumnWidths, [column]: width },
      });
    };
    beginColumnResize(event, {
      move,
      commit: () => {
        if (!sameSource(panesRef.current[id].source, source)) {
          preview(panesRef.current[id].view);
          return;
        }
        updateView(id, {
          filesColumnWidths: { ...panesRef.current[id].view.filesColumnWidths, [column]: width },
        });
      },
      cancel: () => preview(panesRef.current[id].view),
    });
  };

  return (
    <table className="sftp-columns" aria-label={t("sftp.sortColumns")}>
      <thead>
        <tr>
          {columns.map((sort) => (
            <th
              key={sort}
              className={`sftp-columns__${sort}`}
              scope="col"
              title={t("sftp.columnHeaderHint")}
              aria-label={t(
                sort === "name"
                  ? "sftp.sortName"
                  : sort === "type"
                    ? "sftp.sortType"
                    : sort === "size"
                      ? "sftp.sortSize"
                      : "sftp.sortModified",
              )}
              data-column-key={sort}
              style={{
                gridColumn: sort === "name" ? `${columnIndex(sort)} / span 2` : columnIndex(sort),
              }}
              aria-sort={
                view.filesSortBy === sort
                  ? view.filesSortDirection === "asc"
                    ? "ascending"
                    : "descending"
                  : "none"
              }
            >
              <button
                type="button"
                onPointerDown={(event) => {
                  columnReorder.start(
                    event,
                    (target, after) => {
                      const current = panesRef.current[id];
                      if (!sameSource(current.source, source)) return;
                      const visible = current.view.filesColumns ?? [...FILE_COLUMNS];
                      if (!visible.includes(sort) || !visible.includes(target as FileColumn))
                        return;
                      const next = visible.filter((item) => item !== sort);
                      next.splice(next.indexOf(target as FileColumn) + Number(after), 0, sort);
                      updateView(id, { filesColumns: next });
                    },
                    event.currentTarget.closest<HTMLElement>(".sftp-pane__scroll"),
                  );
                }}
                onClick={(event) => {
                  if (columnReorder.suppressClick(event)) return;
                  updateView(id, {
                    filesSortBy: sort,
                    filesSortDirection:
                      view.filesSortBy === sort && view.filesSortDirection === "asc"
                        ? "desc"
                        : "asc",
                  });
                }}
              >
                <span>
                  {t(
                    sort === "name"
                      ? "sftp.sortName"
                      : sort === "type"
                        ? "sftp.sortType"
                        : sort === "size"
                          ? "sftp.sortSize"
                          : "sftp.sortModified",
                  )}
                </span>
                {view.filesSortBy === sort ? (
                  <ArrowUp
                    size={11}
                    className={view.filesSortDirection === "desc" ? "is-desc" : undefined}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
              <span
                className="sftp-columns__resize"
                role="separator"
                aria-orientation="vertical"
                tabIndex={0}
                aria-valuemin={56}
                aria-valuemax={1000}
                aria-valuenow={view.filesColumnWidths?.[sort] ?? DEFAULT_COLUMN_WIDTHS[sort]}
                aria-label={`${t("sftp.sortColumns")}: ${t(sort === "name" ? "sftp.sortName" : sort === "type" ? "sftp.sortType" : sort === "size" ? "sftp.sortSize" : "sftp.sortModified")}`}
                onDragStart={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  updateView(id, {
                    filesColumnWidths: {
                      ...view.filesColumnWidths,
                      [sort]: fitFileColumn(event.currentTarget.closest("th")!, sort),
                    },
                  });
                }}
                title={t("sftp.resizeColumnHint")}
                onPointerDown={(event) => resizeColumn(sort, event)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                  event.preventDefault();
                  event.stopPropagation();
                  const current = view.filesColumnWidths?.[sort] ?? DEFAULT_COLUMN_WIDTHS[sort];
                  const delta = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 50 : 10);
                  updateView(id, {
                    filesColumnWidths: {
                      ...view.filesColumnWidths,
                      [sort]: Math.max(56, Math.min(1000, current + delta)),
                    },
                  });
                }}
              />
            </th>
          ))}
        </tr>
      </thead>
    </table>
  );
}
