import { useLayoutEffect, useState } from "react";

import { type WindowViewRecord } from "@/lib/panels/native/windowViews";

import { useEditors } from "@/store/editors";

import type { EditorPageServices } from "./editorPageServices";

import { mainEditorPageServices } from "./mainEditorPageServices";

import { isSelection } from "./editorWindowBinding";

/** Main keeps its synchronous authoritative edit/history path. Only view state
 * crosses windows; no second filesystem resource or undo stack is created. */
export function useMainEditorWindowServices(
  record: WindowViewRecord,
  tabId: string,
): EditorPageServices {
  const [binding] = useState(() => {
    let ready = false,
      composing = false,
      blocked = false;
    let read = () => mainEditorPageServices.restoreSelection("");
    const expected = record.controller.read(
      "editor.revision",
      (v): v is { documentId: string; version: number } =>
        !!v &&
        typeof (v as { documentId?: unknown }).documentId === "string" &&
        Number.isInteger((v as { version?: unknown }).version),
    );
    const waiters = new Set<() => void>();
    const restored = record.controller.read("editor.selection", isSelection);
    return {
      services: {
        ...mainEditorPageServices,
        restoreSelection: (id: string) => restored ?? mainEditorPageServices.restoreSelection(id),
        interaction(value: boolean) {
          blocked = value;
        },
        rendered(value: boolean) {
          const entry = useEditors.getState().entries[tabId];
          ready =
            value &&
            (!expected ||
              (entry?.documentId === expected.documentId &&
                (entry.version ?? -1) >= expected.version));
          if (ready) {
            for (const done of waiters) done();
            waiters.clear();
          }
        },
        attachView(get: typeof read) {
          read = get;
          return () => {};
        },
        beginComposition: (...args: Parameters<EditorPageServices["beginComposition"]>) => {
          composing = true;
          mainEditorPageServices.beginComposition(...args);
        },
        endComposition: (...args: Parameters<EditorPageServices["endComposition"]>) => {
          composing = false;
          mainEditorPageServices.endComposition(...args);
        },
      },
      mount() {
        const revision = record.controller.registerAsync("editor.revision", async () => {
          const entry = useEditors.getState().entries[tabId];
          return entry?.documentId
            ? { documentId: entry.documentId, version: entry.version ?? 0 }
            : null;
        });
        const unregister = record.controller.registerAsync(
          "editor.selection",
          async () => {
            if (composing || blocked) throw new Error("panel.window.moveInProgress");
            return read();
          },
          async (signal) => {
            if (ready) return;
            await new Promise<void>((resolve, reject) => {
              const done = () => {
                signal.removeEventListener("abort", abort);
                waiters.delete(done);
                resolve();
              };
              const abort = () => {
                waiters.delete(done);
                reject(new Error("panel.window.cancelled"));
              };
              signal.addEventListener("abort", abort, { once: true });
              waiters.add(done);
              if (signal.aborted) abort();
            });
          },
        );
        return () => {
          unregister();
          revision();
        };
      },
    };
  });
  useLayoutEffect(() => binding.mount(), [binding]);
  return binding.services;
}
