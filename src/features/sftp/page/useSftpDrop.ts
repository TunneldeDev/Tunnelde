import { useEffect, useEffectEvent, useRef, useState, type DragEvent } from "react";
import { presentError } from "@/lib/api/errors";
import type { NativeFileHover } from "@/lib/events/nativeDrop";
import {
  clearDragSource,
  hasDragPayload,
  readDragPayload,
  resolveDrop,
  type DragPayload,
} from "@/lib/files/dnd";
import { LOCAL_SOURCE } from "@/lib/files/fs";
import { INTERNAL_DRAG_FINISH } from "@/lib/session/drag/internalDragEvents";
import { toast } from "@/store/ui/toasts";
import { dropDestination, type DropPreview } from "./dropDestination";
import type { PaneId } from "./model";
import type { useSftpPageModel } from "./useSftpPageModel";

type Hover = { x: number; y: number; payload: DragPayload | null; external: boolean };

function externalPayload(paths: string[]): DragPayload | null {
  if (!paths.length) return null;
  // Preview only. The transfer owner re-reads actual entries on drop.
  return {
    source: LOCAL_SOURCE,
    items: paths.map((path) => ({
      path,
      name: path.slice(path.lastIndexOf(path.startsWith("/") ? "/" : "\\") + 1),
      isDir: false,
    })),
  };
}

function unchanged(a: DropPreview | null, b: DropPreview | null) {
  return (
    a?.pane === b?.pane &&
    a?.column === b?.column &&
    a?.folder?.name === b?.folder?.name &&
    a?.folder?.top === b?.folder?.top &&
    a?.folder?.height === b?.folder?.height &&
    a?.path === b?.path &&
    a?.effect === b?.effect &&
    a?.currentEffect === b?.currentEffect &&
    a?.bounds.left === b?.bounds.left &&
    a?.bounds.top === b?.bounds.top &&
    a?.bounds.width === b?.bounds.width &&
    a?.bounds.height === b?.bounds.height
  );
}

export function useSftpDrop(
  { pageRef, panesRef, services, sameFilesystem }: ReturnType<typeof useSftpPageModel>,
  handleDrop: (id: PaneId, directory: string, payload: DragPayload) => void,
  handleNativeDrop: (id: PaneId, directory: string, paths: string[]) => void,
) {
  const [preview, setPreview] = useState<DropPreview | null>(null);
  const [dragged, setDragged] = useState<{ pane: PaneId; path: string } | null>(null);
  const pointer = useRef<Hover | null>(null);
  const clear = () => {
    pointer.current = null;
    setPreview(null);
  };

  function resolve(element: Element | null, hover: Hover): DropPreview | null {
    const target = dropDestination(pageRef.current, panesRef.current, element, hover.x, hover.y);
    if (!target) return null;
    const source = panesRef.current[target.pane].source;
    const effectFor = (path: string) => {
      const action =
        hover.payload && resolveDrop(hover.payload, source, path, undefined, sameFilesystem);
      if (action?.kind === "noop") return "none";
      return !hover.external && action?.kind === "move" ? "move" : "copy";
    };
    const currentEffect = effectFor(target.column.path);
    return {
      ...target,
      currentEffect,
      effect: target.folder ? effectFor(target.path) : currentEffect,
    };
  }

  function show(element: Element | null, hover: Hover) {
    const next = resolve(element, hover);
    pointer.current =
      next || element?.matches("[data-virtual-list], .sftp-virtual-list__row") ? hover : null;
    setPreview((previous) => (unchanged(previous, next) ? previous : next));
    return next;
  }

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    const data = event.dataTransfer;
    if (!hasDragPayload(data)) return;
    event.stopPropagation();
    // Reuse the selection while moving inside a list. A drop always reads
    // its own transfer again, independently of the preview.
    const previous = pointer.current;
    const next = show(event.target as Element, {
      payload: previous && !previous.external ? previous.payload : readDragPayload(data),
      external: false,
      x: event.clientX,
      y: event.clientY,
    });
    data.dropEffect = next?.effect ?? "none";
    if (next && next.effect !== "none") event.preventDefault();
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    if (!hasDragPayload(event.dataTransfer)) return;
    event.stopPropagation();
    clear();
    const payload = readDragPayload(event.dataTransfer);
    if (!payload) return;
    const target = dropDestination(
      pageRef.current,
      panesRef.current,
      event.target as Element,
      event.clientX,
      event.clientY,
    );
    if (!target) return;
    event.preventDefault();
    handleDrop(target.pane, target.path, payload);
  };

  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
      return;
    if (!pointer.current?.external) clear();
  };

  const nativeHover = useEffectEvent((point: NativeFileHover | null) => {
    if (!point || !pageRef.current?.getClientRects().length) {
      if (pointer.current?.external) clear();
      return;
    }
    const { x, y, paths } = point;
    show(document.elementFromPoint(x, y), {
      x,
      y,
      payload: externalPayload(paths),
      external: true,
    });
  });
  const nativeDrop = useEffectEvent((paths: string[], x: number, y: number) => {
    clear();
    const page = pageRef.current;
    if (!page?.getClientRects().length) return;
    const target = dropDestination(page, panesRef.current, document.elementFromPoint(x, y), x, y);
    if (target) handleNativeDrop(target.pane, target.path, paths);
  });

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void services
      .onNativeDrop(
        (paths, x, y) => {
          if (!disposed) nativeDrop(paths, x, y);
        },
        (point) => {
          if (!disposed) nativeHover(point);
        },
      )
      .then((unlisten) => {
        if (disposed) unlisten();
        else cleanup = unlisten;
      })
      .catch((error: unknown) => toast(presentError(error), "error"));
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [services]);

  const refresh = useEffectEvent(() => {
    const hover = pointer.current;
    if (hover) show(document.elementFromPoint(hover.x, hover.y), hover);
  });

  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      if (!pointer.current || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        refresh();
      });
    };
    const finish = () => {
      rows.disconnect();
      clearDragSource();
      setDragged(null);
      clear();
    };
    // A scroll event can precede the virtual list commit. Re-hit after new
    // rows mount even when the mouse hasn't moved again.
    const rows = new MutationObserver(() => {
      rows.disconnect();
      schedule();
    });
    // A virtual row removed by scrolling can no longer bubble dragleave.
    const outsideList = (event: globalThis.DragEvent) => {
      if (!pointer.current || pointer.current.external) return;
      const list = event.target instanceof Element && event.target.closest("[data-column-path]");
      if (!list || !pageRef.current?.contains(list)) clear();
    };
    const onScroll = (event: Event) => {
      if (
        !pointer.current ||
        !(event.target instanceof Element) ||
        !pageRef.current?.contains(event.target)
      )
        return;
      rows.disconnect();
      for (const list of event.target.querySelectorAll("[data-virtual-list]")) {
        rows.observe(list, { childList: true });
      }
      schedule();
    };
    document.addEventListener("dragover", outsideList, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", schedule);
    window.addEventListener("blur", finish);
    document.addEventListener(INTERNAL_DRAG_FINISH, finish);
    document.addEventListener("dragend", finish);
    return () => {
      rows.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("dragover", outsideList, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("blur", finish);
      document.removeEventListener(INTERNAL_DRAG_FINISH, finish);
      document.removeEventListener("dragend", finish);
    };
  }, [pageRef]);
  return { preview, dragged, setDragged, handlers: { onDragOver, onDrop, onDragLeave } };
}
