import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { EditorPreview } from "@/features/editor/EditorPreview";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/viewState";

describe("Markdown split geometry", () => {
  it("adjusts and restores the bounded split ratio without serializing document text", () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    try {
      const controller = createPanelViewState();
      const view = render(
        <PanelViewStateScope controller={controller}>
          <EditorPreview mode="split" content="# Private draft">
            <div>Source</div>
          </EditorPreview>
        </PanelViewStateScope>,
      );
      const separator = screen.getByRole("separator");
      expect(separator.getAttribute("aria-valuenow")).toBe("500");
      fireEvent.keyDown(separator, { key: "ArrowRight" });
      expect(separator.getAttribute("aria-valuenow")).toBe("510");
      fireEvent.keyDown(separator, { key: "End" });
      expect(separator.getAttribute("aria-valuenow")).toBe("800");
      fireEvent.keyDown(separator, { key: "ArrowRight" });
      expect(separator.getAttribute("aria-valuenow")).toBe("800");
      fireEvent.keyDown(separator, { key: "Home" });
      expect(separator.getAttribute("aria-valuenow")).toBe("200");
      fireEvent.keyDown(separator, { key: "ArrowLeft" });
      expect(separator.getAttribute("aria-valuenow")).toBe("200");
      const snapshot = controller.capture();
      expect(snapshot.fields).toEqual({ "editor.previewRatio": 0.2 });
      expect(JSON.stringify(snapshot)).not.toContain("Private draft");
      view.unmount();
      render(
        <PanelViewStateScope controller={createPanelViewState(snapshot)}>
          <EditorPreview mode="split" content="# Private draft">
            <div>Source</div>
          </EditorPreview>
        </PanelViewStateScope>,
      );
      expect(screen.getByRole("separator").getAttribute("aria-valuenow")).toBe("200");
    } finally {
      width.mockRestore();
    }
  });

  it.each([0, 1, -1, "0.5"])("ignores an invalid restored split ratio %j", (ratio) => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    try {
      const controller = createPanelViewState({
        version: 1,
        fields: { "editor.previewRatio": ratio },
      });
      render(
        <PanelViewStateScope controller={controller}>
          <EditorPreview mode="split" content="# Draft">
            <div>Source</div>
          </EditorPreview>
        </PanelViewStateScope>,
      );
      expect(screen.getByRole("separator").getAttribute("aria-valuenow")).toBe("500");
    } finally {
      width.mockRestore();
    }
  });
});
