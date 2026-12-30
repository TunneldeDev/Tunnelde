import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n/i18n";

import { EditorPage } from "@/features/editor/components/EditorPage";

import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

import {
  beginEditorInput,
  editorDocument,
  replaceEditorDocument,
  useEditors,
  type EditorEntry,
} from "@/store/editors";

import { useDialogs } from "@/store/ui/dialogs";

import { useSettings } from "@/store/preferences/settings";

import { useSsh } from "@/store/session/ssh";

import { useWorkspace } from "@/store/workspace";

import { usePlugins } from "@/store/plugins";

import { useFormatting } from "@/lib/plugins/editor/formatting";

import { EditorView } from "@codemirror/view";

function editorView(element: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(element);
  if (!view) throw new Error("CM view not mounted");
  return view;
}

function editorText(element: HTMLElement): string {
  return editorView(element).state.doc.toString();
}

const editorBox = async (name = "draft.txt") => screen.findByRole("textbox", { name });

const entry: EditorEntry = {
  tabId: "editor",
  sessionId: "s1",
  path: "/draft.txt",
  name: "draft.txt",
  content: "\tunsaved draft\r\n\tsecond line\r\n",
  baseline: "original\r\n",
  encoding: "utf-8",
  bom: false,
  loading: false,
  saving: false,
  error: null,
};

afterEach(() => {
  cleanup();
  useEditors.getState().discard("editor");
});

beforeEach(() => {
  useEditors.getState().discard("editor");
  useEditors.setState({ entries: { editor: { ...entry } } });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS } });
  useWorkspace.setState({ tabs: [] });
  useSsh.setState({ sessions: [] });
  usePlugins.setState({ items: [] });
  useFormatting.setState({ busy: [], picker: null });
});

describe("EditorPage undo selection", () => {
  const selection = (
    start: number,
    end = start,
    direction: "forward" | "backward" | "none" = "none",
  ) => ({ start, end, direction });

  const prepareHistory = async () => {
    useEditors.setState({
      entries: {
        editor: {
          ...entry,
          content: "abcdef",
          baseline: "abcdef",
          documentId: "document",
          version: 1,
        },
      },
    });
    render(<EditorPage tabId="editor" active />);
    return (await editorBox()) as HTMLTextAreaElement;
  };

  it("captures the pre-edit caret and restores it through shortcut undo and redo", async () => {
    const textarea = await prepareHistory();
    const view = editorView(textarea);
    view.focus();
    view.dispatch({ selection: { anchor: 3 } });
    fireEvent(
      textarea,
      new InputEvent("beforeinput", { inputType: "insertText", bubbles: true, cancelable: true }),
    );
    view.dispatch({ changes: { from: 3, to: 3, insert: "X" }, selection: { anchor: 4 } });
    await waitFor(() => expect(editorText(textarea)).toBe("abcXdef"));

    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true });
    await waitFor(() => expect(useEditors.getState().entries.editor?.content).toBe("abcdef"));
    expect(editorView(textarea).state.selection.main.from).toBe(3);
    expect(editorView(textarea).state.selection.main.to).toBe(3);

    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(useEditors.getState().entries.editor?.content).toBe("abcXdef"));
  });

  it("keeps a collapsed caret after formatting and redo", async () => {
    const textarea = await prepareHistory();
    const view = editorView(textarea);
    act(() => view.dispatch({ selection: { anchor: 3 } }));
    act(() => {
      replaceEditorDocument(editorDocument("editor")!, "abFORMATef");
    });
    await waitFor(() => expect(editorText(textarea)).toBe("abFORMATef"));
    await waitFor(() => expect(view.state.selection.main.empty).toBe(true));
    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true });
    await waitFor(() => expect(editorText(textarea)).toBe("abcdef"));
    expect(view.state.selection.main.empty).toBe(true);
    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(editorText(textarea)).toBe("abFORMATef"));
    expect(view.state.selection.main.empty).toBe(true);
  });

  it("restores selection through the native beforeinput history path", async () => {
    const textarea = await prepareHistory();
    const view = editorView(textarea);
    view.focus();
    view.dispatch({ selection: { anchor: 3 } });
    beginEditorInput("editor", "insertText", selection(3));
    view.dispatch({ changes: { from: 3, to: 3, insert: "X" }, selection: { anchor: 4 } });
    await waitFor(() => expect(editorText(textarea)).toBe("abcXdef"));

    const nativeUndo = new InputEvent("beforeinput", {
      inputType: "historyUndo",
      bubbles: true,
      cancelable: true,
    });
    textarea.dispatchEvent(nativeUndo);
    expect(nativeUndo.defaultPrevented).toBe(true);
    await waitFor(() => expect(useEditors.getState().entries.editor?.content).toBe("abcdef"));
    expect(editorView(textarea).state.selection.main.from).toBe(3);
  });

  it("restores a ranged selection direction after replacement undo", async () => {
    const textarea = await prepareHistory();
    const view = editorView(textarea);
    view.focus();
    view.dispatch({ selection: { anchor: 4, head: 1 } });
    fireEvent(
      textarea,
      new InputEvent("beforeinput", {
        inputType: "insertReplacementText",
        bubbles: true,
        cancelable: true,
      }),
    );
    view.dispatch({ changes: { from: 1, to: 4, insert: "Q" }, selection: { anchor: 2 } });
    await waitFor(() => expect(editorText(textarea)).toBe("aQef"));

    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true });
    await waitFor(() => expect(useEditors.getState().entries.editor?.content).toBe("abcdef"));
    expect(editorView(textarea).state.selection.main.from).toBe(1);
    expect(editorView(textarea).state.selection.main.to).toBe(4);
    expect(editorView(textarea).state.selection.main.anchor).toBe(4);
  });

  it("keeps raw caret mapping across external replacement and host undo/redo", async () => {
    useEditors.setState({
      entries: {
        editor: {
          ...entry,
          content: "a\r\nb\r\nc\r\ndefgh",
          baseline: "a\r\nb\r\nc\r\ndefgh",
          documentId: "document",
          version: 0,
        },
      },
    });
    render(<EditorPage tabId="editor" active />);
    const textarea = await editorBox();
    replaceEditorDocument(editorDocument("editor")!, "xx\r\nyy\r\nzz\r\nnew\r\nabcdef");
    await waitFor(() =>
      expect(useEditors.getState().entries.editor?.content).toBe("xx\r\nyy\r\nzz\r\nnew\r\nabcdef"),
    );
    const view = editorView(textarea);
    await waitFor(() => expect(view.state.doc.length).toBe(19));
    view.dispatch({ selection: { anchor: 19 } });
    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true });
    await waitFor(() =>
      expect(useEditors.getState().entries.editor?.content).toBe("a\r\nb\r\nc\r\ndefgh"),
    );
    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(useEditors.getState().entries.editor?.content).toBe("xx\r\nyy\r\nzz\r\nnew\r\nabcdef"),
    );
    expect(editorView(textarea).state.selection.main.from).toBe(19);
  });

  it("treats a long IME composition as one host undo transaction", async () => {
    const textarea = await prepareHistory();
    const view = editorView(textarea);
    view.focus();
    view.dispatch({ selection: { anchor: 3 } });
    fireEvent.compositionStart(textarea);
    view.dispatch({ changes: { from: 3, to: 3, insert: "拼" }, selection: { anchor: 4 } });
    view.dispatch({ changes: { from: 4, to: 4, insert: "音" }, selection: { anchor: 5 } });
    fireEvent.compositionEnd(textarea);
    await waitFor(() => expect(useEditors.getState().entries.editor?.content).toBe("abc拼音def"));

    fireEvent.keyDown(textarea, { key: "z", ctrlKey: true });
    await waitFor(() => expect(useEditors.getState().entries.editor?.content).toBe("abcdef"));
  });
});

describe("EditorPage native scrolling and preferences", () => {
  it("uses a native CM scroller and preserves selection/viewport", async () => {
    const { container } = render(<EditorPage tabId="editor" active />);
    const textarea = await editorBox();
    expect(container.querySelector(".td-text-scrollbar")).toBeNull();
    expect(textarea.closest(".cm-scroller")).not.toBeNull();
    const view = editorView(textarea);
    view.dispatch({ selection: { anchor: 5, head: 2 } });
    expect(view.state.selection.main.from).toBe(2);
    expect(view.state.selection.main.to).toBe(5);
  });

  it("updates CM tab width, wrapping and spellcheck without changing the draft", async () => {
    render(<EditorPage tabId="editor" active />);
    const textarea = await editorBox();
    const view = editorView(textarea);
    expect(view.dom.querySelector(".cm-lineNumbers")).not.toBeNull();
    expect(view.state.tabSize).toBe(4);
    expect(textarea.getAttribute("spellcheck")).toBe("false");
    act(() =>
      useSettings.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          editorWordWrap: true,
          editorTabSize: 8,
          editorSpellCheck: true,
        },
      }),
    );
    expect(view.state.tabSize).toBe(8);
    expect(textarea.getAttribute("spellcheck")).toBe("true");
    expect(useEditors.getState().entries.editor?.content).toBe(entry.content);
  });
});

describe("editor close shortcut", () => {
  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "closes the focused clean editor with %j",
    async (modifiers) => {
      useWorkspace.setState({
        tabs: [{ id: "editor", kind: "editor", title: "draft.txt", hostId: null, pinned: false }],
        activeId: "editor",
      });
      useEditors.setState({ entries: { editor: { ...entry, baseline: entry.content } } });
      const close = vi.spyOn(useWorkspace.getState(), "close").mockImplementation(() => {});
      try {
        render(<EditorPage tabId="editor" active />);
        const box = await editorBox();
        expect(fireEvent.keyDown(box, { key: "w", ...modifiers })).toBe(false);
        expect(close).toHaveBeenCalledWith("editor");
      } finally {
        close.mockRestore();
      }
    },
  );

  it("asks before discarding a dirty editor and honors a custom close binding", async () => {
    useWorkspace.setState({
      tabs: [{ id: "editor", kind: "editor", title: "draft.txt", hostId: null, pinned: false }],
    });
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, keyboardShortcuts: { "tab.close": ["Ctrl+Alt+Q"] } },
    });
    const confirm = vi.spyOn(useDialogs.getState(), "confirm").mockImplementation(() => {});
    try {
      render(<EditorPage tabId="editor" active />);
      const box = await editorBox();
      fireEvent.keyDown(box, { key: "w", ctrlKey: true });
      expect(confirm).not.toHaveBeenCalled();
      expect(fireEvent.keyDown(box, { key: "q", ctrlKey: true, altKey: true })).toBe(false);
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({ danger: true, onConfirm: expect.any(Function) }),
      );
      expect(useEditors.getState().entries.editor?.content).toBe(entry.content);
    } finally {
      confirm.mockRestore();
    }
  });
});

describe("editor toolbar help", () => {
  it("uses labelled icon actions with delayed hover help, including disabled actions", async () => {
    useFormatting.setState({ busy: ["editor"] });
    render(<EditorPage tabId="editor" active />);
    await editorBox();
    vi.useFakeTimers();
    try {
      for (const label of ["Save", "Enable recoverable saves", "Formatting…"]) {
        const button = screen.getByRole("button", { name: label });
        expect(button.textContent).toBe("");
        expect(button.querySelector("svg")).toBeTruthy();
        expect(button.hasAttribute("title")).toBe(false);
        const description = document.getElementById(button.getAttribute("aria-describedby")!);
        expect(description?.textContent).toContain(label);
        fireEvent.pointerEnter(button, { pointerType: "mouse" });
        act(() => vi.advanceTimersByTime(349));
        expect(screen.queryByRole("tooltip")).toBeNull();
        act(() => vi.advanceTimersByTime(1));
        expect(screen.getByRole("tooltip").textContent).toContain(label);
        fireEvent.pointerLeave(button);
        act(() => vi.advanceTimersByTime(100));
        expect(screen.queryByRole("tooltip")).toBeNull();
      }
      const save = screen.getByRole("button", { name: "Save" });
      act(() => save.focus());
      expect(screen.getByRole("tooltip").textContent).toBe("Save");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Markdown editor preview", () => {
  it("previews the whole draft, updates beside edits, and preserves the editor and undo state", async () => {
    const content =
      "# Draft heading\n\n- [x] Task\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\nLast paragraph";
    useEditors.setState({
      entries: { editor: { ...entry, path: "/notes.md", name: "notes.md", content } },
    });
    render(<EditorPage tabId="editor" active />);
    const box = await editorBox("notes.md");
    const view = editorView(box);
    act(() => view.dispatch({ selection: { anchor: 2 } }));
    fireEvent.click(screen.getByRole("button", { name: "Markdown view" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Side preview" }));
    await act(() => vi.dynamicImportSettled());
    await screen.findByRole("heading", { name: "Draft heading" });
    expect(screen.getByRole("region", { name: "Preview Markdown" }).textContent).toContain(
      "Last paragraph",
    );
    expect(screen.getByRole("table")).toBeTruthy();
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("separator")).toBeTruthy();
    expect(editorView(box)).toBe(view);
    expect(view.state.selection.main.from).toBe(2);

    act(() => view.dispatch({ changes: { from: 2, to: 7, insert: "Updated" } }));
    await screen.findByRole("heading", { name: "Updated heading" });
    expect(useEditors.getState().entries.editor?.content).toContain("# Updated heading");
    fireEvent.click(screen.getByRole("button", { name: "Markdown view" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Preview Markdown" }));
    expect(screen.queryByRole("textbox", { name: "notes.md" })).toBeNull();
    expect(box.isConnected).toBe(true);
    expect(screen.getByRole("region", { name: "Preview Markdown" }).textContent).toContain(
      "Last paragraph",
    );
    fireEvent.click(screen.getByRole("button", { name: "Markdown view" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Source" }));
    expect(await editorBox("notes.md")).toBe(box);
    expect(screen.queryByRole("region", { name: "Preview Markdown" })).toBeNull();
    fireEvent.keyDown(box, { key: "z", ctrlKey: true });
    await waitFor(() => expect(useEditors.getState().entries.editor?.content).toBe(content));
  });

  it.each(["md", "MARKDOWN", "mdown", "mkd"])("offers preview for .%s files", async (extension) => {
    useEditors.setState({ entries: { editor: { ...entry, path: `/notes.${extension}` } } });
    render(<EditorPage tabId="editor" active />);
    await editorBox();
    expect(screen.getByRole("button", { name: "Markdown view" })).toBeTruthy();
  });

  it("keeps non-Markdown files in source mode", async () => {
    render(<EditorPage tabId="editor" active />);
    await editorBox();
    expect(screen.queryByRole("button", { name: "Markdown view" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Preview Markdown" })).toBeNull();
  });
});
