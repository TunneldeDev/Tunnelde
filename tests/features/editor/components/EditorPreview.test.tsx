import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import {
  EditorPreview,
  EditorPreviewControls,
  type EditorPreviewMode,
} from "@/features/editor/components/EditorPreview";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";

describe("Markdown view choices", () => {
  function Controls({ initialMode }: { initialMode: EditorPreviewMode }) {
    const [mode, setMode] = useState(initialMode);
    return <EditorPreviewControls mode={mode} onChange={setMode} />;
  }

  it("shows exactly one selected text-labelled choice and changes modes", () => {
    for (const [mode, label] of [
      ["edit", "Source"],
      ["preview", "Preview Markdown"],
      ["split", "Side preview"],
    ] as const) {
      const view = render(<Controls initialMode={mode} />);
      const trigger = screen.getByRole("button", { name: "Markdown view" });
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(trigger.textContent).toBe("");
      expect(screen.queryByRole("menuitemradio")).toBeNull();
      fireEvent.click(trigger);
      const choices = screen.getAllByRole("menuitemradio");
      expect(choices.map((choice) => choice.textContent)).toEqual([
        "Source",
        "Preview Markdown",
        "Side preview",
      ]);
      expect(screen.getAllByRole("menuitemradio", { checked: true })).toHaveLength(1);
      expect(screen.getByRole("menuitemradio", { name: label }).getAttribute("aria-checked")).toBe(
        "true",
      );
      for (const choice of choices) {
        const nextLabel = choice.textContent!;
        fireEvent.click(screen.getByRole("menuitemradio", { name: nextLabel }));
        expect(screen.queryByRole("menu")).toBeNull();
        fireEvent.click(trigger);
        expect(screen.getAllByRole("menuitemradio", { checked: true })).toHaveLength(1);
        expect(
          screen.getByRole("menuitemradio", { name: nextLabel }).getAttribute("aria-checked"),
        ).toBe("true");
      }
      view.unmount();
    }
  });

  it("supports keyboard selection and Escape without changing the current choice", () => {
    render(<Controls initialMode="edit" />);
    const trigger = screen.getByRole("button", { name: "Markdown view" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(document.activeElement).toBe(trigger);
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("menuitemradio", { name: "Side preview", checked: true })).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("describes the icon and current mode after delayed hover and on focus", () => {
    vi.useFakeTimers();
    try {
      render(<Controls initialMode="split" />);
      const trigger = screen.getByRole("button", { name: "Markdown view" });
      expect(trigger.hasAttribute("title")).toBe(false);
      const description = document.getElementById(trigger.getAttribute("aria-describedby")!);
      expect(description?.textContent).toBe("Markdown view · Side preview");
      fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
      act(() => vi.advanceTimersByTime(349));
      expect(screen.queryByRole("tooltip")).toBeNull();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByRole("tooltip").textContent).toBe(description?.textContent);
      fireEvent.pointerLeave(trigger);
      act(() => vi.advanceTimersByTime(100));
      expect(screen.queryByRole("tooltip")).toBeNull();
      act(() => trigger.focus());
      expect(screen.getByRole("tooltip").textContent).toBe(description?.textContent);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Markdown split geometry", () => {
  it("adjusts and restores the bounded split ratio without serializing document text", async () => {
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
      await act(() => vi.dynamicImportSettled());
      await screen.findByRole("heading", { name: "Private draft" });
      const snapshot = controller.capture();
      expect(snapshot.fields).toEqual({ "editor.previewRatio": 0.2, "editor.markdownReady": null });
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
