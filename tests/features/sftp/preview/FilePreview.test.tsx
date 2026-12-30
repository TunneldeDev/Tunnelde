import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { FilePreview } from "@/features/sftp/preview/FilePreview";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { useFilePreview } from "@/store/files/filePreview";
import { api } from "@/lib/api/ipc";
import { usePlugins } from "@/store/plugins";
import { plugin } from "../../../fixtures/plugins";
import { useMarketplace } from "@/store/plugins/marketplace";
import { useWorkspace } from "@/store/workspace";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (id: string) => `preview://localhost/${id}`,
}));

vi.mock("@/lib/api/ipc", () => ({
  api: {
    searchPreviewLocal: vi.fn(),
    sftpReadText: vi.fn(),
    openLocalPath: vi.fn(),
    filePreviewOpen: vi.fn(),
    filePreviewClose: vi.fn(),
  },
}));

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useFilePreview.setState({ file: null, id: null, browser: null, presentation: "quickLook" });
  usePanelWindows.setState({
    available: false,
    snapshot: { windows: [], panels: [], transfers: [] },
  });
  usePlugins.setState({ items: [] });
  vi.clearAllMocks();
  vi.mocked(api.filePreviewClose).mockResolvedValue();
});

describe("file preview", () => {
  it("reads local text without opening an external application and restores focus on close", async () => {
    vi.mocked(api.searchPreviewLocal).mockResolvedValue({
      content: "hello preview",
      size: 13,
      encoding: "utf-8",
      bom: false,
    });
    render(
      <>
        <button onClick={() => useFilePreview.getState().show("C:\\notes.txt")}>Preview</button>
        <FilePreview />
      </>,
    );
    const trigger = screen.getByRole("button", { name: "Preview" });
    trigger.focus();
    fireEvent.click(trigger);
    expect((await screen.findByRole("textbox")).getAttribute("aria-readonly")).toBe("true");
    expect(api.searchPreviewLocal).toHaveBeenCalledWith("C:\\notes.txt");
    expect(api.openLocalPath).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens local text from preview in the built-in editor", async () => {
    const open = vi.fn();
    useWorkspace.setState({ openLocalEditor: open });
    vi.mocked(api.searchPreviewLocal).mockResolvedValue({
      content: "hello",
      size: 5,
      encoding: "utf-8",
      bom: false,
    });
    useFilePreview.getState().show("C:\\notes.txt");
    render(<FilePreview />);
    await screen.findByRole("textbox");
    const edit = screen.getByRole("button", { name: "Edit text" });
    const dock = screen.getByRole("button", { name: "Dock preview" });
    expect(edit.classList.contains("td-btn--md")).toBe(true);
    expect(edit.className).toBe(dock.className);
    fireEvent.click(edit);
    expect(open).toHaveBeenCalledWith("C:\\notes.txt");
    expect(api.openLocalPath).not.toHaveBeenCalled();
    expect(useFilePreview.getState().file).toBeNull();
  });

  it("reads remote Markdown through the selected session and switches to source", async () => {
    vi.mocked(api.sftpReadText).mockResolvedValue({ content: "# Preview title", size: 15 });
    useFilePreview.getState().show("/srv/readme.md", 0, 0, { kind: "remote", sessionId: "ssh-2" });
    render(<FilePreview />);
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByRole("heading", { name: "Preview title" })).toBeTruthy();
    expect(api.sftpReadText).toHaveBeenCalledWith("ssh-2", "/srv/readme.md", undefined);
    expect(api.searchPreviewLocal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show source" }));
    const source = await screen.findByRole("textbox");
    expect(EditorView.findFromDOM(source)!.state.doc.toString()).toBe("# Preview title");
    expect(source.closest(".file-preview__code")).toBeTruthy();
  });

  it("ignores a stale request when another file is selected", async () => {
    let finish!: (value: {
      content: string;
      size: number;
      encoding: "utf-8";
      bom: boolean;
    }) => void;
    vi.mocked(api.searchPreviewLocal)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce({ content: "new content", size: 11, encoding: "utf-8", bom: false });
    useFilePreview.getState().show("/old.txt");
    render(<FilePreview />);
    act(() => useFilePreview.getState().show("/new.txt"));
    await screen.findByRole("textbox");
    await act(async () =>
      finish({ content: "old content", size: 11, encoding: "utf-8", bom: false }),
    );
    expect(EditorView.findFromDOM(screen.getByRole("textbox"))!.state.doc.toString()).toBe(
      "new content",
    );
  });

  it("captures the selected session and reloads a fresh activation of the same text file", async () => {
    const source = { kind: "remote" as const, sessionId: "selected-session" };
    vi.mocked(api.sftpReadText).mockResolvedValue({ content: "first", size: 5 });
    useFilePreview.getState().show("/same.txt", 0, 0, source);
    source.sessionId = "unselected-session";
    render(<FilePreview />);
    expect(EditorView.findFromDOM(await screen.findByRole("textbox"))!.state.doc.toString()).toBe(
      "first",
    );
    expect(api.sftpReadText).toHaveBeenCalledWith("selected-session", "/same.txt", undefined);
    let finish!: (value: {
      content: string;
      size: number;
      encoding: "utf-8";
      bom: boolean;
    }) => void;
    vi.mocked(api.sftpReadText).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    act(() =>
      useFilePreview
        .getState()
        .show("/same.txt", 0, 0, { kind: "remote", sessionId: "selected-session" }),
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
    await act(async () => finish({ content: "fresh", size: 5, encoding: "utf-8", bom: false }));
    expect(EditorView.findFromDOM(screen.getByRole("textbox"))!.state.doc.toString()).toBe("fresh");
  });

  it.each([undefined, new Error("First read failed")])(
    "clears a failed builtin read when the same file is opened again (%j)",
    async (cause) => {
      vi.mocked(api.searchPreviewLocal)
        .mockRejectedValueOnce(cause)
        .mockResolvedValueOnce({ content: "recovered", size: 9, encoding: "utf-8", bom: false });
      useFilePreview.getState().show("/same.txt");
      render(<FilePreview />);
      await screen.findByRole("alert");
      act(() => useFilePreview.getState().show("/same.txt"));
      expect(EditorView.findFromDOM(await screen.findByRole("textbox"))!.state.doc.toString()).toBe(
        "recovered",
      );
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("offers preview extensions for binary files without attempting a text read", () => {
    useFilePreview.getState().show("/photo.png");
    render(<FilePreview />);
    fireEvent.click(screen.getByRole("button", { name: "Find preview plugins" }));
    expect(useMarketplace.getState().query).toBe("@tag:preview");
    expect(useFilePreview.getState().file).toBeNull();
    expect(api.searchPreviewLocal).not.toHaveBeenCalled();
  });

  it("opens remote image providers without an editor action and revokes on close", async () => {
    usePlugins.setState({
      items: [
        {
          ...plugin,
          id: "previews",
          runtime: "theme",
          filePreviews: [{ id: "image", name: "Images", renderer: "image", extensions: ["png"] }],
        },
      ],
    });
    vi.mocked(api.filePreviewOpen).mockImplementation(async (id) => ({
      id,
      size: 123,
      renderer: "image",
    }));
    useFilePreview
      .getState()
      .show("/photo.PNG", 0, 0, { kind: "remote", sessionId: "ssh-preview" });
    render(<FilePreview />);
    const image = await screen.findByRole("img", { name: "photo.PNG" });
    expect(image.getAttribute("src")).toMatch(/^preview:\/\/localhost\//);
    expect(api.filePreviewOpen).toHaveBeenCalledWith(
      expect.any(String),
      "previews:image",
      "/photo.PNG",
      "ssh-preview",
    );
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(api.filePreviewClose).toHaveBeenCalledWith(
      vi.mocked(api.filePreviewOpen).mock.calls[0]![0],
    );
    expect(api.sftpReadText).not.toHaveBeenCalled();
  });

  it("revokes late responses after close and reacts to removed providers", async () => {
    usePlugins.setState({
      items: [
        {
          ...plugin,
          filePreviews: [{ id: "image", name: "Images", renderer: "image", extensions: ["png"] }],
        },
      ],
    });
    let finish!: () => void;
    vi.mocked(api.filePreviewOpen).mockImplementation(
      (id) =>
        new Promise((resolve) => {
          finish = () => resolve({ id, size: 12, renderer: "image" });
        }),
    );
    useFilePreview.getState().show("/photo.png");
    render(<FilePreview />);
    act(() => usePlugins.setState({ items: [] }));
    expect(screen.getByRole("button", { name: "Find preview plugins" })).toBeTruthy();
    await act(async () => finish());
    expect(screen.queryByRole("img")).toBeNull();
    expect(api.filePreviewClose).toHaveBeenCalledTimes(2);
  });

  it("retains its remote media ticket when language changes and translates a later playback error", async () => {
    usePlugins.setState({
      items: [
        {
          ...plugin,
          filePreviews: [{ id: "video", name: "Video", renderer: "video", extensions: ["mp4"] }],
        },
      ],
    });
    vi.mocked(api.filePreviewOpen).mockImplementation(async (id) => ({
      id,
      size: 123,
      renderer: "video",
    }));
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    useFilePreview.getState().show("/movie.mp4", 0, 0, { kind: "remote", sessionId: "ssh-media" });
    render(<FilePreview />);
    const player = await screen.findByLabelText("movie.mp4");
    const src = player.getAttribute("src");
    await act(async () => {
      await i18n.changeLanguage("zh-CN");
    });
    expect(screen.getByLabelText("movie.mp4")).toBe(player);
    expect(player.getAttribute("src")).toBe(src);
    expect(api.filePreviewOpen).toHaveBeenCalledTimes(1);
    expect(api.filePreviewClose).not.toHaveBeenCalled();
    fireEvent.error(player);
    expect(screen.getByRole("alert").textContent).toBe(i18n.t("preview.mediaError"));
    expect(api.filePreviewClose).toHaveBeenCalledExactlyOnceWith(
      vi.mocked(api.filePreviewOpen).mock.calls[0]![0],
    );
    await act(async () => {
      await i18n.changeLanguage("en-US");
    });
    expect(screen.getByRole("alert").textContent).toBe(i18n.t("preview.mediaError"));
    expect(api.filePreviewOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByLabelText("movie.mp4");
    expect(api.filePreviewOpen).toHaveBeenCalledTimes(2);
  });
});

it("loads only the current browser file, navigates from preview and toggles closed with Space", async () => {
  vi.mocked(api.searchPreviewLocal).mockImplementation(async (path) => ({
    content: path,
    size: path.length,
    encoding: "utf-8",
    bom: false,
  }));
  useFilePreview
    .getState()
    .browse("/a.txt", { kind: "local" }, { id: "pane", paths: ["/a.txt", "/b.txt", "/c.txt"] });
  render(<FilePreview />);
  const text = await screen.findByRole("textbox");
  expect(api.searchPreviewLocal).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(text, { key: "ArrowDown" });
  await screen.findByText("b.txt");
  expect(useFilePreview.getState().file?.path).toBe("/b.txt");
  expect(api.searchPreviewLocal).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(await screen.findByRole("textbox"), { key: "ArrowLeft" });
  await screen.findByText("a.txt");
  fireEvent.keyDown(await screen.findByRole("textbox"), { key: " ", repeat: true });
  expect(useFilePreview.getState().file).not.toBeNull();
  fireEvent.keyDown(screen.getByRole("textbox"), { key: " " });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("does not steal preview buttons' activation or modified navigation keys", async () => {
  vi.mocked(api.searchPreviewLocal).mockResolvedValue({
    content: "hello",
    size: 5,
    encoding: "utf-8",
    bom: false,
  });
  useFilePreview
    .getState()
    .browse("/a.txt", { kind: "local" }, { id: "pane", paths: ["/a.txt", "/b.txt"] });
  render(<FilePreview />);
  const text = await screen.findByRole("textbox");
  fireEvent.keyDown(text, { key: "ArrowDown", shiftKey: true });
  fireEvent.keyDown(screen.getByRole("button", { name: "Edit text" }), { key: " " });
  expect(useFilePreview.getState().file?.path).toBe("/a.txt");
});

it("follows only its originating visible docked pane and retains the selected session", () => {
  useFilePreview.setState({ presentation: "docked" });
  useFilePreview
    .getState()
    .browse(
      "/a.txt",
      { kind: "remote", sessionId: "one" },
      { id: "pane", paths: ["/a.txt", "/b.txt"] },
    );
  const before = useFilePreview.getState().id;
  useFilePreview
    .getState()
    .browse(
      "/b.txt",
      { kind: "remote", sessionId: "two" },
      { id: "pane", paths: ["/b.txt"] },
      true,
    );
  useFilePreview
    .getState()
    .browse(
      "/b.txt",
      { kind: "remote", sessionId: "one" },
      { id: "other", paths: ["/b.txt"] },
      true,
    );
  expect(useFilePreview.getState().id).toBe(before);
  useFilePreview
    .getState()
    .browse(
      "/b.txt",
      { kind: "remote", sessionId: "one" },
      { id: "pane", paths: ["/a.txt", "/b.txt"] },
      true,
    );
  expect(useFilePreview.getState().file?.path).toBe("/b.txt");
  useFilePreview.getState().navigate(1);
  expect(useFilePreview.getState().file?.path).toBe("/b.txt");
  useFilePreview.getState().show("/c.txt");
  expect(useFilePreview.getState().browser).toBeNull();
});

it("updates a preview owned by a native window without pulling it back into main", () => {
  useFilePreview
    .getState()
    .browse("/a.txt", { kind: "local" }, { id: "pane", paths: ["/a.txt", "/b.txt"] });
  useFilePreview.setState({ presentation: "docked" });
  usePanelWindows.setState({
    available: true,
    snapshot: {
      windows: [],
      panels: [{ panelId: "filePreview", windowId: "satellite", generation: 1 }],
      transfers: [],
    },
  });
  const activate = vi.spyOn(useWorkspace.getState(), "activate");
  useFilePreview
    .getState()
    .browse("/b.txt", { kind: "local" }, { id: "pane", paths: ["/a.txt", "/b.txt"] }, true);
  expect(useFilePreview.getState().file?.path).toBe("/b.txt");
  useFilePreview.getState().navigate(-1);
  expect(useFilePreview.getState().file?.path).toBe("/a.txt");
  expect(activate).not.toHaveBeenCalled();
});
