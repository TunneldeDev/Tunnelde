import "./support";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import type { FsSource } from "@/lib/api/types";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

import { useSettings } from "@/store/preferences/settings";

import { useWorkspace } from "@/store/workspace";
import { useFileClipboard } from "@/store/files/fileClipboard";
import { useFilePreview } from "@/store/files/filePreview";

import { useContextMenu } from "@/store/ui/contextMenu";
import { usePlugins } from "@/store/plugins";
import { plugin } from "../../../fixtures/plugins";

import * as mountedMenu from "@/lib/plugins/files/mountFileMenu";

import { currentPath, fsMock, listingFor, localListing, openPath, remoteListing } from "./support";

describe("SftpPage file interactions", () => {
  it("opens local text inside Tunnelde and offers the system application separately", async () => {
    render(<SftpPage sessionId="session-1" />);
    const file = await screen.findByText("notes.txt");
    fireEvent.doubleClick(file);
    expect(useWorkspace.getState().openLocalEditor).toHaveBeenCalledWith("C:\\work\\notes.txt");
    expect(fsMock.openLocal).not.toHaveBeenCalled();
    fireEvent.contextMenu(file);
    const item = useContextMenu
      .getState()
      .menu?.items.find((entry) => entry.label === "Open with system application");
    expect(item).toBeTruthy();
    item!.onSelect();
    expect(fsMock.openLocal).toHaveBeenCalledWith("C:\\work\\notes.txt");
  });

  it("offers a contributed action only on matching remote entries", async () => {
    usePlugins.setState({
      items: [
        {
          ...plugin,
          id: "file-tool",
          name: "File Tool",
          permissions: ["sftp.read"],
          commands: [
            {
              id: "inspect",
              title: "Inspect",
              fileMenu: { sources: ["remote"], kinds: ["file"], extensions: ["md"] },
            },
          ],
        },
      ],
    });
    render(<SftpPage sessionId="session-1" />);
    fireEvent.contextMenu(await screen.findByText("notes.txt"));
    expect(
      useContextMenu.getState().menu?.items.some((item) => item.label === "File Tool: Inspect"),
    ).toBe(false);
    fireEvent.contextMenu(screen.getByText("readme.md"));
    expect(
      useContextMenu.getState().menu?.items.some((item) => item.label === "File Tool: Inspect"),
    ).toBe(true);
  });

  it("adds a mounted-file action only to the menu that requested it", async () => {
    let finish!: () => void;
    const discover = vi.spyOn(mountedMenu, "discoverMountedFileActions").mockImplementationOnce(
      (_session, _path, onAction) =>
        new Promise((resolve) => {
          finish = () => {
            onAction?.(action);
            resolve([action]);
          };
        }),
    );
    const action: mountedMenu.MountedFileAction = {
      pluginId: "sshfs-lite",
      pluginName: "SSHFS Lite",
      fingerprint: "test",
      mount: { id: "m1", sessionId: "session-1", remotePath: "/srv", mountPoint: "Z:\\" },
    };
    render(<SftpPage sessionId="session-1" />);
    const remoteFile = await screen.findByText("readme.md");
    fireEvent.contextMenu(remoteFile);
    expect(discover).toHaveBeenCalledWith("session-1", "/srv/app/readme.md", expect.any(Function));
    fireEvent.contextMenu(screen.getByText("notes.txt"));
    await act(async () => finish());
    expect(
      useContextMenu.getState().menu?.items.some((item) => item.label.includes("SSHFS Lite")),
    ).toBe(false);
    discover.mockImplementationOnce(async (_session, _path, onAction) => {
      onAction?.(action);
      return [action];
    });
    const reveal = vi.spyOn(mountedMenu, "revealMountedFile").mockResolvedValueOnce();
    fireEvent.contextMenu(remoteFile);
    await waitFor(() =>
      expect(
        useContextMenu.getState().menu?.items.some((item) => item.label.includes("SSHFS Lite")),
      ).toBe(true),
    );
    useContextMenu
      .getState()
      .menu!.items.find((item) => item.label.includes("SSHFS Lite"))!
      .onSelect();
    expect(reveal).toHaveBeenCalledWith(action, "session-1", "/srv/app/readme.md");
    discover.mockRestore();
    reveal.mockRestore();
  });

  it("previews the selected local or remote file from the toolbar or Space, without editing it", async () => {
    useFilePreview.setState({ file: null });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const buttons = screen.getAllByRole("button", { name: "Preview file" });
    expect((buttons[0] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("src"));
    expect((buttons[0] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("notes.txt"));
    fireEvent.click(buttons[0]!);
    expect(useFilePreview.getState().file).toMatchObject({
      path: "C:\\work\\notes.txt",
      source: { kind: "local" },
    });
    fireEvent.click(screen.getByText("readme.md"));
    const pane = document.querySelectorAll(".sftp-pane__body")[1]!;
    fireEvent.keyDown(pane, { key: " " });
    expect(useFilePreview.getState().file).toMatchObject({
      path: "/srv/app/readme.md",
      source: { kind: "remote", sessionId: "session-1" },
    });
    expect(useWorkspace.getState().openEditor).not.toHaveBeenCalled();
    expect(fsMock.openLocal).not.toHaveBeenCalled();
    expect(useFilePreview.getState().browser?.paths).toContain("/srv/app/readme.md");
    expect(useFilePreview.getState().browser?.paths).not.toContain("/srv/app/logs");
  });
  it("opens a folder in the next column and preserves the parent for changing branches", async () => {
    fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) => {
      if (source.kind === "local" && path === "C:\\work\\src")
        return {
          path,
          entries: [{ ...localListing.entries[0], name: "child.ts", path: `${path}\\child.ts` }],
        };
      return listingFor(source);
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.click(screen.getAllByRole("button", { name: "View options" })[0]!);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Column view" }));
    fireEvent.click(screen.getByText("src"));
    expect(await screen.findByText("child.ts")).toBeTruthy();
    expect(screen.getByText("notes.txt")).toBeTruthy();
    const columns = document.querySelectorAll('.sftp-miller__column [role="listbox"]');
    expect(columns.length).toBe(2);
    const proxy = within(columns[1]! as HTMLElement).getByRole("textbox", {
      name: "Type to select a file or folder",
    });
    expect(document.activeElement).toBe(proxy);
    fireEvent.keyDown(proxy, { key: "Home" });
    expect(
      within(columns[1]! as HTMLElement).getByRole("option", { selected: true }).textContent,
    ).toContain("child.ts");
    fireEvent.keyDown(proxy, { key: "ArrowLeft" });
    expect(screen.queryByText("child.ts")).toBeNull();
    expect(currentPath()).toBe("C:\\work");
  });

  it("copies the ancestor column branch rather than a selected child file", async () => {
    fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) => {
      if (source.kind === "local" && path === "C:\\work\\src")
        return {
          path,
          entries: [{ ...localListing.entries[0], name: "child.ts", path: `${path}\\child.ts` }],
        };
      return listingFor(source);
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.click(screen.getAllByRole("button", { name: "View options" })[0]!);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Column view" }));
    fireEvent.click(screen.getByText("src"));
    await screen.findByText("child.ts");
    const columns = document.querySelectorAll('.sftp-miller__column [role="listbox"]');
    fireEvent.keyDown(columns[1]!, { key: "Home" });
    fireEvent.keyDown(columns[0]!, { key: "c", ctrlKey: true });
    expect(useFileClipboard.getState().clip?.items[0]?.path).toBe("C:\\work\\src");
    expect(currentPath()).toBe("C:\\work");
  });

  it.each(["background", "file", "folder"])(
    "resolves native drops against the ancestor column %s",
    async (target) => {
      const { mainFilePageServices } = await import("@/features/sftp/runtime/mainFilePageServices");
      const nativeDrop = vi.spyOn(mainFilePageServices, "onNativeDrop").mockResolvedValue(() => {});
      const external = {
        ...localListing.entries[0],
        name: "external.txt",
        path: "C:\\inbox\\external.txt",
      };
      fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) => {
        if (source.kind === "local" && path === "C:\\inbox") return { path, entries: [external] };
        if (source.kind === "local" && path === "C:\\work\\src")
          return {
            path,
            entries: [{ ...localListing.entries[0], name: "child.ts", path: `${path}\\child.ts` }],
          };
        return listingFor(source);
      });
      const view = render(<SftpPage sessionId="session-1" />);
      await screen.findByText("notes.txt");
      fireEvent.click(screen.getAllByRole("button", { name: "View options" })[0]!);
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "Column view" }));
      fireEvent.click(screen.getByText("src"));
      await screen.findByText("child.ts");
      const ancestor = view.container.querySelector('.sftp-miller__column [role="listbox"]')!;
      const hit =
        target === "background"
          ? ancestor
          : within(ancestor as HTMLElement).getByText(target === "file" ? "notes.txt" : "src");
      vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
        new DOMRect(0, 0, 800, 600),
      ] as unknown as DOMRectList);
      const originalHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => hit });
      try {
        await act(async () => nativeDrop.mock.calls[0]![0]([external.path], 10, 10));
        const directory = target === "folder" ? "C:\\work\\src" : "C:\\work";
        await waitFor(() =>
          expect(fsMock.transfer).toHaveBeenCalledExactlyOnceWith(
            { kind: "local" },
            external.path,
            { kind: "local" },
            `${directory}\\external.txt`,
            false,
            false,
            expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
          ),
        );
        expect(fsMock.rename).not.toHaveBeenCalled();
      } finally {
        if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
        else Reflect.deleteProperty(document, "elementFromPoint");
      }
    },
  );

  it("commits Chinese IME input once and selects the matching file", async () => {
    fsMock.list.mockImplementation(async (source: FsSource) =>
      source.kind === "local"
        ? {
            ...localListing,
            entries: [
              ...localListing.entries,
              {
                ...localListing.entries[0],
                name: "微信-Installer.exe",
                path: "C:\\work\\微信-Installer.exe",
              },
            ],
          }
        : remoteListing,
    );
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    const proxy = within(local).getByRole("textbox", { name: "Type to select a file or folder" });
    fireEvent.compositionStart(proxy);
    fireEvent.compositionEnd(proxy, { data: "微信" });
    fireEvent.change(proxy, { target: { value: "微信" } });
    expect(within(local).getByRole("option", { selected: true }).textContent).toContain(
      "微信-Installer.exe",
    );
  });

  it("loads breadcrumb child folders only on expansion and navigates through the menu", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const before = fsMock.list.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Subfolders of C:\\work" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "src" }));
    await waitFor(() =>
      expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\src"),
    );
    expect(fsMock.list.mock.calls.length).toBeGreaterThan(before);
  });

  it("retries a failed subfolder listing without closing and reopening the menu", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fsMock.list.mockRejectedValueOnce(new Error("Unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Subfolders of C:\\work" }));
    const refresh = await screen.findByRole("menuitem", { name: "Refresh" });
    fireEvent.keyDown(refresh, { key: "Enter" });
    const folder = await screen.findByRole("menuitem", { name: "src" });
    expect(document.activeElement).toBe(folder);
    fireEvent.click(folder);
    expect(screen.queryByRole("menuitem", { name: "src" })).toBeNull();
    await waitFor(() => expect(currentPath(0)).toBe("C:\\work\\src"));
  });

  it("does not navigate on WebKit's IME confirmation Enter", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("readme.md");
    const input = openPath(1);
    fireEvent.change(input, { target: { value: "/srv/项目" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: false, keyCode: 229 });
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe("/srv/项目");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.isConnected).toBe(false);
    await waitFor(() => expect(fsMock.list).toHaveBeenCalledWith(expect.anything(), "/srv/项目"));
  });

  it("uses customized file bindings and consumes them before global workbench commands", async () => {
    useSettings.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        preloadDirs: false,
        keyboardShortcuts: { "files.newFile": ["Mod+Y"], "host.new": ["Mod+Y"] },
      },
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    const workbench = vi.fn();
    window.addEventListener("keydown", workbench);
    try {
      fireEvent.keyDown(local, { key: "y", ctrlKey: true });
      expect(screen.getByRole("textbox", { name: "File name" })).toBeTruthy();
      expect(workbench).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByRole("textbox", { name: "File name" }), { key: "Escape" });
      fireEvent.keyDown(local, { key: "n", ctrlKey: true });
      expect(screen.queryByRole("textbox", { name: "File name" })).toBeNull();
    } finally {
      window.removeEventListener("keydown", workbench);
    }
  });
  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "focuses and selects the current panel path with Ctrl/Cmd+L (%j)",
    async (modifier) => {
      render(<SftpPage sessionId="session-1" />);
      await screen.findByText("notes.txt");
      await screen.findByText("readme.md");
      const local = screen.getAllByRole("listbox")[0]!;
      act(() => local.focus());
      expect(fireEvent.keyDown(local, { key: "l", ...modifier })).toBe(false);
      const localPath = screen.getByRole("textbox", { name: "Path" }) as HTMLInputElement;
      expect(document.activeElement).toBe(localPath);
      expect(localPath.selectionStart).toBe(0);
      expect(localPath.selectionEnd).toBe(localPath.value.length);
      fireEvent.keyDown(localPath, { key: "Escape" });

      const remotePane = document.querySelectorAll<HTMLElement>(".sftp-pane")[1]!;
      const refresh = within(remotePane).getByRole("button", { name: "Refresh" });
      act(() => refresh.focus());
      fireEvent.keyDown(refresh, { key: "l", ...modifier });
      const remotePath = within(remotePane).getByRole("textbox", {
        name: "Path",
      }) as HTMLInputElement;
      expect(document.activeElement).toBe(remotePath);
      expect(remotePath.selectionStart).toBe(0);
      expect(remotePath.selectionEnd).toBe(remotePath.value.length);

      fireEvent.change(remotePath, { target: { value: "/draft/path" } });
      remotePath.setSelectionRange(4, 4);
      fireEvent.keyDown(remotePath, { key: "l", ...modifier });
      expect(remotePath.value).toBe("/draft/path");
      expect(remotePath.selectionStart).toBe(0);
      expect(remotePath.selectionEnd).toBe("/draft/path".length);
    },
  );

  it("shows this computer next to the session panel", async () => {
    render(<SftpPage sessionId="session-1" />);

    expect(await screen.findByText("This computer")).toBeTruthy();
    expect(await screen.findByText("web-01")).toBeTruthy();
    expect(await screen.findByText("notes.txt")).toBeTruthy();
    expect(await screen.findByText("readme.md")).toBeTruthy();
  });

  it("reports a slow initial listing outside the file list and waits before showing an empty folder", async () => {
    let resolveListing!: (listing: typeof remoteListing) => void;
    fsMock.list.mockImplementation((source: FsSource) =>
      source.kind === "local"
        ? Promise.resolve(localListing)
        : new Promise((resolve) => {
            resolveListing = resolve;
          }),
    );
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const remote = screen.getAllByRole("listbox")[1]!;
    const pane = remote.closest(".sftp-pane") as HTMLElement;
    expect(remote.getAttribute("aria-busy")).toBe("true");
    expect(within(remote).queryByRole("status")).toBeNull();
    expect(within(pane).getByRole("status").textContent).toBe("Loading…");
    expect(within(remote).queryByText("Empty folder")).toBeNull();

    await act(async () => resolveListing({ ...remoteListing, entries: [] }));
    expect(remote.getAttribute("aria-busy")).toBe("false");
    expect(within(pane).getByRole("status").textContent).toBe("0 items");
    expect(within(remote).getByText("Empty folder")).toBeTruthy();
  });

  it.each(["refresh", "navigate"])(
    "keeps existing rows in place while a remote %s is pending",
    async (action) => {
      render(<SftpPage sessionId="session-1" />);
      const row = (await screen.findByText("readme.md")).closest(".sftp-row")!;
      const remote = screen.getAllByRole("listbox")[1]!;
      const pane = remote.closest(".sftp-pane") as HTMLElement;
      const contents = Array.from(remote.children);
      let resolveListing!: (listing: typeof remoteListing) => void;
      fsMock.list.mockImplementation((source: FsSource) =>
        source.kind === "local"
          ? Promise.resolve(localListing)
          : new Promise((resolve) => {
              resolveListing = resolve;
            }),
      );
      if (action === "refresh") {
        fireEvent.click(row);
        fireEvent.click(within(pane).getByRole("button", { name: "Refresh" }));
      } else {
        const path = openPath(1);
        fireEvent.change(path, { target: { value: "/srv/other" } });
        fireEvent.keyDown(path, { key: "Enter" });
      }
      expect(remote.getAttribute("aria-busy")).toBe("true");
      expect(within(pane).getByRole("status").textContent).toBe("Loading…");
      expect(within(remote).queryByRole("status")).toBeNull();
      expect(Array.from(remote.children)).toEqual(contents);
      expect(within(remote).getByText("readme.md").closest(".sftp-row")).toBe(row);

      await act(async () =>
        resolveListing({
          ...remoteListing,
          ...(action === "navigate" ? { path: "/srv/other", entries: [] } : {}),
        }),
      );
      expect(remote.getAttribute("aria-busy")).toBe("false");
      expect(within(pane).getByRole("status").textContent).toBe(
        action === "refresh" ? "1 items" : "0 items",
      );
      if (action === "refresh") {
        expect(within(remote).getByRole("option", { selected: true })).toBe(row);
        expect(Array.from(remote.children)).toEqual(contents);
      } else expect(within(remote).getByText("Empty folder")).toBeTruthy();
    },
  );

  it("renames in place from the keyboard", async () => {
    render(<SftpPage sessionId="session-1" />);
    const row = (await screen.findByText("notes.txt")).closest(".sftp-row") as HTMLElement;
    fireEvent.click(row);

    const local = screen.getAllByRole("listbox")[0] as HTMLElement;
    fireEvent.keyDown(local, { key: "F2" });

    const input = (await screen.findByDisplayValue("notes.txt")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "todo.txt" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(fsMock.rename).toHaveBeenCalledWith(
        { kind: "local" },
        "C:\\work\\notes.txt",
        "C:\\work\\todo.txt",
      );
    });
  });

  it("creates an empty file from the header", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");

    fireEvent.click(screen.getAllByRole("button", { name: "New file" })[0]!);
    const input = screen.getByPlaceholderText("File name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "draft.md" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(fsMock.createFile).toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\draft.md");
    });
  });

  it("reveals the new inline row instead of scrolling to an old selection", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scroll,
    });
    try {
      render(<SftpPage sessionId="session-1" />);
      fireEvent.click((await screen.findByText("notes.txt")).closest(".sftp-row")!);
      fireEvent.click(screen.getAllByRole("button", { name: "New file" })[0]!);
      await waitFor(() => {
        const latest = scroll.mock.contexts.at(-1) as HTMLElement | undefined;
        expect(latest?.classList.contains("is-creating")).toBe(true);
      });
      expect(document.activeElement?.closest(".sftp-row")?.classList.contains("is-creating")).toBe(
        true,
      );
    } finally {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", descriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  it("copies the selected entry into the other panel", async () => {
    render(<SftpPage sessionId="session-1" />);
    const row = (await screen.findByText("notes.txt")).closest(".sftp-row") as HTMLElement;
    fireEvent.click(row);

    fireEvent.click(screen.getAllByRole("button", { name: "Upload" })[0]!);

    await waitFor(() => {
      expect(fsMock.transfer).toHaveBeenCalledWith(
        { kind: "local" },
        "C:\\work\\notes.txt",
        { kind: "remote", sessionId: "session-1" },
        "/srv/app/notes.txt",
        false,
        false,
        expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
      );
    });
  });

  it("transfers a whole selection", async () => {
    render(<SftpPage sessionId="session-1" />);
    const notes = (await screen.findByText("notes.txt")).closest(".sftp-row") as HTMLElement;
    const source = (await screen.findByText("src")).closest(".sftp-row") as HTMLElement;

    fireEvent.click(notes);
    fireEvent.click(source, { ctrlKey: true });
    await waitFor(() => expect(screen.getByText("2 selected")).toBeTruthy());

    fireEvent.click(screen.getAllByRole("button", { name: "Upload" })[0]!);

    await waitFor(() => {
      expect(fsMock.transfer).toHaveBeenCalledTimes(2);
    });
    expect(fsMock.transfer).toHaveBeenCalledWith(
      { kind: "local" },
      "C:\\work\\src",
      { kind: "remote", sessionId: "session-1" },
      "/srv/app/src",
      false,
      false,
      expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
    );
  });

  it("selects everything with the keyboard", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0] as HTMLElement;
    fireEvent.keyDown(local, { key: "a", ctrlKey: true });
    await waitFor(() => expect(screen.getByText("2 selected")).toBeTruthy());
  });

  it("opens local files in the editor", async () => {
    render(<SftpPage sessionId="session-1" />);
    const row = (await screen.findByText("notes.txt")).closest(".sftp-row") as HTMLElement;
    fireEvent.doubleClick(row);

    await waitFor(() => {
      expect(useWorkspace.getState().openLocalEditor).toHaveBeenCalledWith("C:\\work\\notes.txt");
    });
    expect(fsMock.openLocal).not.toHaveBeenCalled();
  });
});
