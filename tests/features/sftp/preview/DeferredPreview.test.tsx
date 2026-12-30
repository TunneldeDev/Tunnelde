import "@/i18n/i18n";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";
import { PreviewRenderer } from "@/features/sftp/preview/PreviewRenderer";
import type { PreviewFile } from "@/store/files/filePreview";

// Deliberately hold the real renderers at the async boundary. No timers, native
// file reads or private source text should be needed to stage a destination.
const loads = vi.hoisted(() => {
  function gate() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }
  return { code: gate(), markdown: gate(), markdownLoaded: gate(), started: vi.fn() };
});
vi.mock("@/features/sftp/preview/CodePreview", async (original) => {
  loads.started("code");
  await loads.code.promise;
  return original();
});
vi.mock("@/features/plugins/views/components/PluginMarkdownView", async (original) => {
  loads.started("markdown");
  await loads.markdown.promise;
  const module = await original();
  loads.markdownLoaded.resolve();
  return module;
});

const file: PreviewFile = { path: "notes.md", line: 0, column: 0, source: { kind: "local" } };

it("delays handoff and callbacks until the selected renderer commits and ignores a retired import", async () => {
  const controller = createPanelViewState();
  const onReady = vi.fn(() => !!document.querySelector('[data-panel-focus="preview.text"]'));
  render(
    <PanelViewStateScope controller={controller}>
      <PreviewRenderer
        file={file}
        renderer="markdown"
        read={{ status: "ready", content: "# Private" }}
        onReady={onReady}
      />
    </PanelViewStateScope>,
  );
  await vi.waitFor(() => expect(loads.started).toHaveBeenCalledExactlyOnceWith("markdown"));
  expect(screen.getByRole("status")).toBeTruthy();
  expect(() => controller.capture()).toThrow("panel.window.viewNotReady");
  expect(onReady).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Show source" }));
  await vi.waitFor(() => expect(loads.started).toHaveBeenCalledWith("code"));
  const staged = vi.fn();
  const waiting = controller.waitReady(new AbortController().signal).then(staged);
  await act(async () => {
    loads.markdown.resolve();
    await loads.markdownLoaded.promise;
  });
  expect(staged).not.toHaveBeenCalled();
  expect(onReady).not.toHaveBeenCalled();
  expect(screen.queryByRole("heading")).toBeNull();
  await act(async () => {
    loads.code.resolve();
    await vi.dynamicImportSettled();
  });
  await waiting;
  expect(staged).toHaveBeenCalledOnce();
  expect(onReady).toHaveBeenCalledOnce();
  expect(onReady).toHaveReturnedWith(true);
  expect(screen.getByRole("textbox").getAttribute("aria-readonly")).toBe("true");
  expect(JSON.stringify(controller.capture())).not.toContain("Private");
  fireEvent.click(screen.getByRole("button", { name: "Render Markdown" }));
  expect(await screen.findByRole("heading", { name: "Private" })).toBeTruthy();
  expect(loads.started).toHaveBeenCalledTimes(2);
});
