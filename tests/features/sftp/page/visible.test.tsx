import "./support";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import type { FileEntry, FsSource } from "@/lib/api/types";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useDialogs } from "@/store/ui/dialogs";

import { useSettings } from "@/store/preferences/settings";
import { useSsh } from "@/store/session/ssh";

import { useWorkspace } from "@/store/workspace";
import { useFileClipboard } from "@/store/files/fileClipboard";

import { DRAG_MIME } from "@/lib/files/dnd";
import { api } from "@/lib/api/ipc";
import { useContextMenu } from "@/store/ui/contextMenu";

import * as clipboard from "@/lib/session/clipboard";

import {
  currentPath,
  fsMock,
  localListing,
  openPath,
  remoteListing,
  resizePointer,
  session,
} from "./support";

describe("SftpPage visible file interactions", () => {
  const hidden: FileEntry = {
    name: ".env",
    path: "C:\\work\\.env",
    isDir: false,
    isHidden: true,
    size: 5,
    modified: null,
    permissions: null,
  };
  const withHidden = () => {
    fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) => {
      const listing =
        source.kind === "local"
          ? { ...localListing, entries: [...localListing.entries, hidden] }
          : remoteListing;
      return { ...listing, path: path ?? listing.path };
    });
  };

  it("selects, ranges, and batches only visible rows in their displayed order", async () => {
    withHidden();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    expect(screen.queryByText(".env")).toBeNull();
    const body = screen.getAllByRole("listbox")[0]!;
    expect(
      within(body)
        .getAllByRole("option")
        .map((row) => row.dataset.path),
    ).toEqual(["C:\\work\\src", "C:\\work\\notes.txt"]);
    fireEvent.keyDown(body, { key: "Home" });
    fireEvent.keyDown(body, { key: "ArrowDown", shiftKey: true });
    expect(within(body).getAllByRole("option", { selected: true })).toHaveLength(2);
    fireEvent.keyDown(body, { key: "a", ctrlKey: true });
    fireEvent.keyDown(body, { key: "c", ctrlKey: true });
    expect(useFileClipboard.getState().clip?.items.map((entry) => entry.name)).toEqual([
      "src",
      "notes.txt",
    ]);
  });

  it("scopes the hidden shortcut to the file list and ignores invisible old selections", async () => {
    withHidden();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const path = openPath();
    fireEvent.keyDown(path, { key: "h", ctrlKey: true });
    expect(useSettings.getState().settings.filesShowHidden).toBe(false);
    const body = screen.getAllByRole("listbox")[0]!;
    fireEvent.keyDown(body, { key: "h", ctrlKey: true });
    fireEvent.click((await within(body).findByText(".env")).closest(".sftp-row")!);
    fireEvent.keyDown(body, { key: "h", ctrlKey: true });
    expect(within(body).queryByText(".env")).toBeNull();
    fireEvent.keyDown(body, { key: "Delete" });
    expect(useDialogs.getState().confirm).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: "Upload" })[0]!.hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("checks hidden raw entries when creating a file with an existing name", async () => {
    withHidden();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.click(screen.getAllByRole("button", { name: "New file" })[0]!);
    const input = document.querySelector(".sftp-row.is-creating input")!;
    fireEvent.change(input, { target: { value: ".env" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(fsMock.createFile).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toBe(".env");
  });

  it("requires overwrite confirmation for an invisible paste destination", async () => {
    withHidden();
    useFileClipboard.setState({
      clip: {
        source: { kind: "local" },
        action: "copy",
        items: [{ path: "C:\\elsewhere\\.env", name: ".env", isDir: false }],
      },
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(useDialogs.getState().confirm).toHaveBeenCalled());
    expect(fsMock.copy).not.toHaveBeenCalled();
    const dialog = vi.mocked(useDialogs.getState().confirm).mock.calls[0]![0];
    expect(dialog.body).toContain(".env");
  });

  it("applies view menu preferences immediately without reading the filesystem again", async () => {
    withHidden();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const reads = fsMock.list.mock.calls.length;
    fireEvent.click(screen.getAllByRole("button", { name: "View options" })[0]!);
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Show hidden files" }));
    const body = screen.getAllByRole("listbox")[0]!;
    expect(await within(body).findByText(".env")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "View options" })[0]!);
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Folders first" }));
    await waitFor(() =>
      expect(within(body).getAllByRole("option")[0]!.dataset.path).toBe(hidden.path),
    );
    expect(fsMock.list).toHaveBeenCalledTimes(reads);
  });

  it.each(["create", "rename"] as const)(
    "temporarily reveals a hidden file after %s and clears it on navigation",
    async (operation) => {
      let entries: FileEntry[] = [...localListing.entries];
      fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) =>
        source.kind === "local" ? { path: path ?? localListing.path, entries } : remoteListing,
      );
      fsMock.createFile.mockImplementation(async () => {
        entries = [...entries, hidden];
      });
      fsMock.rename.mockImplementation(async () => {
        entries = [...entries.filter((entry) => entry.name !== "notes.txt"), hidden];
      });
      render(<SftpPage sessionId="session-1" />);
      const notes = await screen.findByText("notes.txt");
      const body = screen.getAllByRole("listbox")[0]!;
      if (operation === "create")
        fireEvent.click(screen.getAllByRole("button", { name: "New file" })[0]!);
      else {
        fireEvent.click(notes.closest(".sftp-row")!);
        fireEvent.keyDown(body, { key: "F2" });
      }
      const input = document.querySelector(".sftp-row input")!;
      fireEvent.change(input, { target: { value: ".env" } });
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() =>
        expect(
          within(body).getByText(".env").closest(".sftp-row")?.getAttribute("aria-selected"),
        ).toBe("true"),
      );
      expect(useSettings.getState().settings.filesShowHidden).toBe(false);
      fireEvent.keyDown(body, { key: "Backspace" });
      await waitFor(() => expect(currentPath()).toBe("C:\\"));
      expect(within(body).queryByText(".env")).toBeNull();
    },
  );

  it("copies paths through the native-aware clipboard helper", async () => {
    const copy = vi.spyOn(clipboard, "copyText").mockImplementation(() => undefined);
    render(<SftpPage sessionId="session-1" />);
    fireEvent.contextMenu((await screen.findByText("notes.txt")).closest(".sftp-row")!);
    useContextMenu
      .getState()
      .menu!.items.find((item) => item.label === "Copy path")!
      .onSelect();
    expect(copy).toHaveBeenCalledExactlyOnceWith("C:\\work\\notes.txt");
  });

  it("keeps two panels and simultaneous tabs independent and restores a saved host after reconnect", async () => {
    withHidden();
    const rendered = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    fireEvent.keyDown(local, { key: "h", ctrlKey: true });
    expect(within(local).getByText(".env")).toBeTruthy();
    expect(useSettings.getState().settings.filesShowHidden).toBe(DEFAULT_SETTINGS.filesShowHidden);
    const localPane = local.closest(".sftp-pane")!;
    const remotePane = screen.getAllByRole("listbox")[1]!.closest(".sftp-pane")!;
    fireEvent.click(within(localPane as HTMLElement).getByRole("button", { name: "Size" }));
    expect(
      within(localPane as HTMLElement)
        .getByRole("columnheader", { name: "Size" })
        .getAttribute("aria-sort"),
    ).toBe("ascending");
    expect(
      within(remotePane as HTMLElement)
        .getByRole("columnheader", { name: "Name" })
        .getAttribute("aria-sort"),
    ).toBe("ascending");
    const second = render(<SftpPage sessionId="session-1" />);
    await waitFor(() => expect(screen.getAllByRole("listbox")).toHaveLength(4));
    await waitFor(() =>
      expect(within(screen.getAllByRole("listbox")[2]!).getByText(".env")).toBeTruthy(),
    );
    fireEvent.keyDown(local, { key: "h", ctrlKey: true });
    expect(within(local).queryByText(".env")).toBeNull();
    expect(within(screen.getAllByRole("listbox")[2]!).getByText(".env")).toBeTruthy();
    fireEvent.keyDown(local, { key: "h", ctrlKey: true });
    second.unmount();
    rendered.unmount();
    useSsh.setState({ sessions: [{ ...session, id: "session-reconnected" }] });
    render(<SftpPage sessionId="session-reconnected" />);
    expect(await screen.findByText(".env")).toBeTruthy();
    expect(
      screen.getAllByRole("columnheader", { name: "Size" })[0]!.getAttribute("aria-sort"),
    ).toBe("ascending");
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "filters only the current panel with Ctrl/Cmd+F and clears on Escape (%j)",
    async (modifier) => {
      render(<SftpPage sessionId="session-1" />);
      await screen.findByText("notes.txt");
      await screen.findByText("readme.md");
      const local = screen.getAllByRole("listbox")[0]!;
      fireEvent.click(within(local).getByText("src"));
      fireEvent.keyDown(local, { key: "f", ...modifier });
      const filter = screen.getByRole("textbox", { name: "Filter files" });
      await waitFor(() => expect(document.activeElement).toBe(filter));
      fireEvent.change(filter, { target: { value: "NOTES" } });
      expect(within(local).queryByText("src")).toBeNull();
      expect(within(local).getByText("notes.txt")).toBeTruthy();
      expect(screen.getByText("readme.md")).toBeTruthy();
      fireEvent.keyDown(local, { key: "Delete" });
      expect(useDialogs.getState().confirm).not.toHaveBeenCalled();
      fireEvent.keyDown(local, { key: "a", ctrlKey: true });
      fireEvent.keyDown(local, { key: "c", ctrlKey: true });
      expect(useFileClipboard.getState().clip?.items.map((item) => item.name)).toEqual([
        "notes.txt",
      ]);
      fireEvent.keyDown(filter, { key: "Escape" });
      expect(screen.queryByRole("textbox", { name: "Filter files" })).toBeNull();
      expect(local.contains(document.activeElement)).toBe(true);
      expect(within(local).getByText("src")).toBeTruthy();
    },
  );

  it("folds groups without retaining invisible selections or forwarding group keyboard events", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    fireEvent.click(screen.getAllByRole("button", { name: "View options" })[0]!);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Group by type" }));
    fireEvent.click(within(local).getByText("src"));
    const group = within(local).getByRole("button", { name: /Folders 1/ });
    const before = fsMock.list.mock.calls.length;
    fireEvent.keyDown(group, { key: "Enter" });
    expect(fsMock.list).toHaveBeenCalledTimes(before);
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(within(local).queryByText("src")).toBeNull();
    fireEvent.keyDown(local, { key: "Delete" });
    expect(useDialogs.getState().confirm).not.toHaveBeenCalled();
    fireEvent.keyDown(local, { key: "a", ctrlKey: true });
    expect(
      within(local)
        .getAllByRole("option", { selected: true })
        .map((row) => row.dataset.path),
    ).toEqual(["C:\\work\\notes.txt"]);
    fireEvent.click(group);
    expect(within(local).getByText("src")).toBeTruthy();
  });

  it("offers native file manager actions only for local entries", async () => {
    const reveal = vi.spyOn(api, "revealLocalPath").mockResolvedValue();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const [local, remote] = screen.getAllByRole("listbox");
    fireEvent.contextMenu(within(local!).getByText("notes.txt").closest(".sftp-row")!);
    const action = useContextMenu
      .getState()
      .menu?.items.find((item) => item.label === "Reveal in file manager");
    expect(action).toBeTruthy();
    action?.onSelect();
    expect(reveal).toHaveBeenCalledWith("C:\\work\\notes.txt");
    fireEvent.contextMenu(within(remote!).getByText("readme.md").closest(".sftp-row")!);
    expect(
      useContextMenu.getState().menu?.items.some((item) => item.label === "Reveal in file manager"),
    ).toBe(false);
    fireEvent.contextMenu(within(local!).getByText("src").closest(".sftp-row")!);
    useContextMenu
      .getState()
      .menu?.items.find((item) => item.label === "Open folder in file manager")
      ?.onSelect();
    expect(fsMock.openLocal).toHaveBeenCalledWith("C:\\work\\src");
    reveal.mockRestore();
  });

  it("updates the keyboard cursor when a different entry is selected by its context menu", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    fireEvent.click(within(local).getByText("src"));
    fireEvent.contextMenu(within(local).getByText("notes.txt").closest(".sftp-row")!);
    fireEvent.keyDown(local, { key: "F2" });
    expect((local.querySelector(".sftp-row input") as HTMLInputElement).value).toBe("notes.txt");
  });

  it("renames the sole selected item after Ctrl-click deselects the keyboard cursor item", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    fireEvent.click(within(local).getByText("notes.txt"));
    fireEvent.click(within(local).getByText("src"), { ctrlKey: true });
    fireEvent.click(within(local).getByText("src"), { ctrlKey: true });
    expect(within(local).getAllByRole("option", { selected: true })[0]!.dataset.path).toBe(
      "C:\\work\\notes.txt",
    );
    fireEvent.keyDown(local, { key: "F2" });
    expect((local.querySelector(".sftp-row input") as HTMLInputElement).value).toBe("notes.txt");
  });

  it("navigates to the parent directory with Alt+Up instead of moving the selection", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    fireEvent.keyDown(local, { key: "ArrowUp", altKey: true });
    await waitFor(() => expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\"));
  });

  it("supports Finder command navigation and hidden file shortcuts without changing Ctrl+Up", async () => {
    withHidden();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    fireEvent.keyDown(local, { key: "ArrowUp", ctrlKey: true });
    expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "C:\\");
    fireEvent.keyDown(local, { key: ".", code: "Period", metaKey: true, shiftKey: true });
    expect(within(local).getByText(".env")).toBeTruthy();
    fireEvent.click(within(local).getByText("notes.txt"));
    fireEvent.keyDown(local, { key: "ArrowDown", metaKey: true });
    expect(useWorkspace.getState().openLocalEditor).toHaveBeenCalledWith("C:\\work\\notes.txt");
    fireEvent.keyDown(local, { key: "ArrowUp", metaKey: true });
    await waitFor(() => expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\"));
  });
});

it.each([{ ctrlKey: true }, { metaKey: true }])(
  "keeps file commands available after toolbar focus (%j) without hijacking button activation",
  async (modifier) => {
    render(<SftpPage sessionId="session-1" />);
    fireEvent.click((await screen.findByText("notes.txt")).closest(".sftp-row")!);
    const pane = document.querySelectorAll<HTMLElement>(".sftp-pane")[0]!;
    const preview = within(pane).getByRole("button", { name: "Preview file" });
    act(() => preview.focus());
    fireEvent.keyDown(preview, { key: "c", ...modifier });
    expect(useFileClipboard.getState().clip?.items.map((item) => item.name)).toEqual(["notes.txt"]);
    expect(fireEvent.keyDown(preview, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(preview, { key: " " })).toBe(true);
    fireEvent.keyDown(preview, { key: "n", ...modifier });
    expect(within(pane).getByRole("textbox", { name: "File name" })).toBeTruthy();
  },
);

it("tracks keyboard focus in the other pane and marks the actual focused proxy for restoration", async () => {
  render(<SftpPage sessionId="session-1" />);
  await screen.findByText("readme.md");
  const panes = document.querySelectorAll<HTMLElement>(".sftp-pane");
  const body = within(panes[1]!).getByRole("listbox");
  act(() => body.focus());
  expect(panes[1]!.classList.contains("is-active")).toBe(true);
  expect(panes[0]!.classList.contains("is-active")).toBe(false);
  expect(document.activeElement?.getAttribute("data-panel-focus")).toBe("file:b:type");
  fireEvent.keyDown(document.activeElement!, { key: "a", ctrlKey: true });
  expect(within(body).getAllByRole("option", { selected: true })).toHaveLength(1);
});

it("rejects a drop that became busy after hover", async () => {
  render(<SftpPage sessionId="session-1" />);
  const row = (await screen.findByText("notes.txt")).closest(".sftp-row")!;
  await screen.findByText("readme.md");
  const data: Record<string, string> = {};
  const dataTransfer = {
    types: [DRAG_MIME],
    setData: (key: string, value: string) => {
      data[key] = value;
    },
    getData: (key: string) => data[key] ?? "",
  };
  fireEvent.dragStart(row, { dataTransfer });
  const remote = screen.getAllByRole("listbox")[1]!;
  fireEvent.dragOver(remote, { dataTransfer });
  let resolve!: (value: typeof remoteListing) => void;
  fsMock.list.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pane = remote.closest(".sftp-pane") as HTMLElement;
  fireEvent.click(within(pane).getByRole("button", { name: "Refresh" }));
  expect(remote.getAttribute("aria-busy")).toBe("true");
  fireEvent.drop(remote, { dataTransfer });
  expect(fsMock.transfer).not.toHaveBeenCalled();
  await act(async () => resolve(remoteListing));
  fireEvent.dragEnd(row);
});

it.each(["drop", "Escape"])(
  "runs file pointer gestures through the mounted browser surface: %s",
  async (finish) => {
    const { installInternalDrag } = await import("@/lib/session/drag/useInternalDrag");
    const dispose = installInternalDrag();
    const view = render(<SftpPage sessionId="session-1" />);
    try {
      const row = (await screen.findByText("notes.txt")).closest(".sftp-row")!;
      const remoteRow = (await screen.findByText("readme.md")).closest(".sftp-row")!;
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: () => remoteRow,
      });
      fireEvent(row, resizePointer("pointerdown", 10));
      fireEvent(document, resizePointer("pointermove", 70));
      expect(document.querySelector("[data-drag-preview]")).toBeTruthy();
      expect(remoteRow.closest(".sftp-pane__body")!.classList.contains("is-drop")).toBe(true);
      if (finish === "Escape") {
        fireEvent.keyDown(document, { key: "Escape" });
        expect(fsMock.transfer).not.toHaveBeenCalled();
      } else {
        fireEvent(document, resizePointer("pointerup", 70));
        await waitFor(() =>
          expect(fsMock.transfer).toHaveBeenCalledExactlyOnceWith(
            { kind: "local" },
            "C:\\work\\notes.txt",
            { kind: "remote", sessionId: "session-1" },
            "/srv/app/notes.txt",
            false,
            false,
            expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
          ),
        );
      }
      expect(document.querySelector("[data-drag-preview]")).toBeNull();
      expect(row.getAttribute("draggable")).toBe("true");
      expect(document.querySelector(".is-drop")).toBeNull();
    } finally {
      act(() => dispose());
      view.unmount();
    }
  },
);

it("routes a real list proxy once through window capture with a non-modal panel open", async () => {
  const { dispatchShortcuts } = await import("@/lib/keyboard/routing");
  const capture = (event: KeyboardEvent) => dispatchShortcuts(event);
  window.addEventListener("keydown", capture, true);
  const floating = document.createElement("section");
  floating.setAttribute("role", "dialog");
  floating.setAttribute("aria-modal", "false");
  document.body.append(floating);
  const set = vi.spyOn(useFileClipboard.getState(), "set");
  try {
    render(<SftpPage sessionId="session-1" />);
    fireEvent.click((await screen.findByText("notes.txt")).closest(".sftp-row")!);
    expect(document.activeElement?.classList.contains("sftp-type-select")).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "c", ctrlKey: true });
    expect(set).toHaveBeenCalledOnce();
    expect(useFileClipboard.getState().clip?.items[0]?.name).toBe("notes.txt");
  } finally {
    floating.remove();
    window.removeEventListener("keydown", capture, true);
  }
});

it.each(["/C:/Users/用户/report.txt", "/C:/", "/srv/report.txt"])(
  "copies a remote path in its editable spelling: %s",
  async (path) => {
    const copy = vi.spyOn(clipboard, "copyText").mockImplementation(() => undefined);
    fsMock.list.mockImplementation(async (source: FsSource) =>
      source.kind === "remote"
        ? {
            path: "/",
            entries: [{ name: "target-file", path, isDir: false, size: 1, modified: 0 }],
          }
        : localListing,
    );
    render(<SftpPage sessionId="session-1" />);
    fireEvent.contextMenu((await screen.findByText("target-file")).closest(".sftp-row")!);
    useContextMenu
      .getState()
      .menu!.items.find((item) => item.label === "Copy path")!
      .onSelect();
    expect(copy).toHaveBeenCalledExactlyOnceWith(path.startsWith("/C:/") ? path.slice(1) : path);
  },
);
