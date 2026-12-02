import "./support";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { SftpPage } from "@/features/sftp/SftpPage";
import type { FsSource } from "@/lib/api/types";

import { useDialogs } from "@/store/dialogs";

import { useTransfers } from "@/store/transfers";
import { useBackgroundTasks } from "@/lib/tasks/background";

import { useFileClipboard } from "@/store/fileClipboard";

import { DRAG_MIME } from "@/lib/files/dnd";

import { domainEvents } from "@/lib/events/domain";

import {
  currentPath,
  fsMock,
  listingFor,
  localListing,
  openPath,
  remoteListing,
  session,
} from "./support";

describe("SftpPage asynchronous interactions", () => {
  it.each(["button", "keyboard", "external"] as const)(
    "preserves a multi-selection and range anchor across a %s refresh",
    async (trigger) => {
      render(<SftpPage sessionId="session-1" />);
      await screen.findByText("notes.txt");
      const local = screen.getAllByRole("listbox")[0]!;
      fireEvent.click(within(local).getByText("notes.txt"));
      fireEvent.click(within(local).getByText("src"), { ctrlKey: true });
      const before = fsMock.list.mock.calls.length;
      if (trigger === "external")
        act(() => domainEvents.filesChanged({ source: { kind: "local" }, origin: "another-pane" }));
      else if (trigger === "keyboard") fireEvent.keyDown(local, { key: "F5" });
      else fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0]!);
      await waitFor(() => expect(fsMock.list.mock.calls.length).toBeGreaterThan(before));
      await waitFor(() => expect(local.getAttribute("aria-busy")).toBe("false"));
      expect(within(local).getAllByRole("option", { selected: true })).toHaveLength(2);
      fireEvent.keyDown(local, { key: "ArrowDown", shiftKey: true });
      expect(within(local).getAllByRole("option", { selected: true })).toHaveLength(2);
      fireEvent.keyDown(local, { key: "c", ctrlKey: true });
      expect(useFileClipboard.getState().clip?.items.map((entry) => entry.name)).toEqual([
        "src",
        "notes.txt",
      ]);
    },
  );

  it("prunes vanished selections and keeps keyboard actions on a surviving file", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const local = screen.getAllByRole("listbox")[0]!;
    fireEvent.click(within(local).getByText("notes.txt"));
    fireEvent.click(within(local).getByText("src"), { ctrlKey: true });
    fsMock.list.mockImplementation(async (source: FsSource) =>
      source.kind === "local"
        ? { ...localListing, entries: [localListing.entries[0]!] }
        : remoteListing,
    );
    act(() => domainEvents.filesChanged({ source: { kind: "local" }, origin: "another-pane" }));
    await waitFor(() => expect(within(local).queryByText("src")).toBeNull());
    expect(within(local).getByRole("option", { selected: true }).textContent).toContain(
      "notes.txt",
    );
    fireEvent.keyDown(local, { key: "F2" });
    expect(await screen.findByDisplayValue("notes.txt")).toBeTruthy();
  });

  it("keeps a path draft and its focus when another pane changes files", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const input = openPath();
    fireEvent.change(input, { target: { value: "C:\\unfinished" } });
    const before = fsMock.list.mock.calls.length;
    act(() => domainEvents.filesChanged({ source: { kind: "local" }, origin: "another-pane" }));
    await waitFor(() => expect(fsMock.list.mock.calls.length).toBeGreaterThan(before));
    await waitFor(() =>
      expect(screen.getAllByRole("listbox")[0]!.getAttribute("aria-busy")).toBe("false"),
    );
    expect(input.value).toBe("C:\\unfinished");
    expect(document.activeElement).toBe(input);
  });

  it("starts a new selection on navigation even when the destination has matching entries", async () => {
    render(<SftpPage sessionId="session-1" />);
    fireEvent.click(await screen.findByText("notes.txt"));
    const input = openPath();
    fireEvent.change(input, { target: { value: "C:\\elsewhere" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(currentPath()).toBe("C:\\elsewhere"));
    expect(screen.getAllByRole("listbox")[0]!.querySelector('[aria-selected="true"]')).toBeNull();
  });

  it("refreshes an in-flight navigation destination and discards the superseded response", async () => {
    const pending: Array<(value: typeof localListing) => void> = [];
    fsMock.list.mockImplementation((source: FsSource, path?: string | null) => {
      if (source.kind === "local" && path === "C:\\next")
        return new Promise((resolve) => pending.push(resolve));
      return Promise.resolve(listingFor(source));
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const path = openPath();
    fireEvent.change(path, { target: { value: "C:\\next" } });
    fireEvent.keyDown(path, { key: "Enter" });
    expect(pending).toHaveLength(1);
    act(() =>
      window.dispatchEvent(
        new CustomEvent("tunnelde:files-changed", {
          detail: { source: { kind: "local" }, origin: "other-tab" },
        }),
      ),
    );
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => pending[1]!({ ...localListing, path: "C:\\next", entries: [] }));
    await act(async () =>
      pending[0]!({ ...localListing, path: "C:\\obsolete", entries: localListing.entries }),
    );
    expect(currentPath()).toBe("C:\\next");
    expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "C:\\work");
  });

  it("does not clear a new directory's inline draft when an earlier create operation completes", async () => {
    let finish!: () => void;
    fsMock.createFile.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.click(screen.getAllByRole("button", { name: "New file" })[0]!);
    const oldInput = document.querySelector(".sftp-row.is-creating input")!;
    fireEvent.change(oldInput, { target: { value: "first.txt" } });
    fireEvent.keyDown(oldInput, { key: "Enter" });
    const path = openPath();
    fireEvent.change(path, { target: { value: "C:\\elsewhere" } });
    fireEvent.keyDown(path, { key: "Enter" });
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "New file" })[0]!.hasAttribute("disabled")).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "New file" })[0]!);
    const newInput = document.querySelector(".sftp-row.is-creating input")!;
    fireEvent.change(newInput, { target: { value: "second.txt" } });
    await act(async () => finish());
    await waitFor(() =>
      expect(
        (document.querySelector(".sftp-row.is-creating input") as HTMLInputElement)?.value,
      ).toBe("second.txt"),
    );
    expect(currentPath()).toBe("C:\\elsewhere");
  });

  it("refreshes the copied destination when completion arrives before the transfer id response", async () => {
    fsMock.transfer.mockImplementation(async () => {
      useTransfers.getState().apply({
        id: "already-done",
        direction: "transfer",
        name: "notes.txt",
        transferred: 12,
        total: 12,
        status: "done",
        error: null,
      });
      domainEvents.filesChanged({
        source: { kind: "remote", sessionId: "session-1" },
        origin: "native-transfer",
      });
      return "already-done";
    });
    render(<SftpPage sessionId="session-1" />);
    fireEvent.click((await screen.findByText("notes.txt")).closest(".sftp-row")!);
    fireEvent.click(screen.getAllByRole("button", { name: "Upload" })[0]!);
    await waitFor(() =>
      expect(fsMock.list).toHaveBeenCalledWith(
        { kind: "remote", sessionId: "session-1" },
        "/srv/app",
      ),
    );
    expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "C:\\work");
  });

  it("coalesces background file changes without rereading unrelated sources", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    await screen.findByText("readme.md");
    fsMock.list.mockClear();
    act(() => {
      for (let index = 0; index < 100; index++) {
        domainEvents.filesChanged({ source: { kind: "local" }, origin: "background-task" });
        domainEvents.filesChanged({
          source: { kind: "remote", sessionId: "unrelated-session" },
          origin: "background-task",
        });
      }
    });
    await waitFor(() => expect(fsMock.list).toHaveBeenCalledTimes(1));
    expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\work");
  });

  it("refreshes both endpoints of a background move and cancels queued reads on unmount", async () => {
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    await screen.findByText("readme.md");
    fsMock.list.mockClear();
    act(() => {
      domainEvents.filesChanged({ source: { kind: "local" }, origin: "background-task" });
      domainEvents.filesChanged({
        source: { kind: "remote", sessionId: session.id },
        origin: "background-task",
      });
    });
    await waitFor(() => expect(fsMock.list).toHaveBeenCalledTimes(2));
    expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\work");
    expect(fsMock.list).toHaveBeenCalledWith({ kind: "remote", sessionId: session.id }, "/srv/app");
    fsMock.list.mockClear();
    act(() => domainEvents.filesChanged({ source: { kind: "local" }, origin: "background-task" }));
    view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(fsMock.list).not.toHaveBeenCalled();
  });

  it("removes only successfully moved items from a cut batch and refreshes after partial failure", async () => {
    useFileClipboard.setState({
      clip: {
        source: { kind: "local" },
        action: "cut",
        items: [
          { path: "C:\\elsewhere\\one.txt", name: "one.txt", isDir: false },
          { path: "C:\\elsewhere\\two.txt", name: "two.txt", isDir: false },
        ],
      },
    });
    fsMock.rename
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Permission denied"));
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.rename).toHaveBeenCalledTimes(2));
    expect(useFileClipboard.getState().clip?.items.map((entry) => entry.name)).toEqual(["two.txt"]);
    await waitFor(() =>
      expect(fsMock.list.mock.calls.filter(([, path]) => path === "C:\\work")).toHaveLength(2),
    );
  });

  it("does not let a slower previous directory replace the current directory", async () => {
    let resolveSlow!: (value: typeof localListing) => void;
    fsMock.list.mockImplementation((source: FsSource, path?: string | null) => {
      if (path === "C:\\slow")
        return new Promise((resolve) => {
          resolveSlow = resolve;
        });
      return Promise.resolve({ ...listingFor(source), path: path ?? listingFor(source).path });
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const path = openPath();
    fireEvent.change(path, { target: { value: "C:\\slow" } });
    fireEvent.keyDown(path, { key: "Enter" });
    const nextPath = openPath();
    fireEvent.change(nextPath, { target: { value: "C:\\fast" } });
    fireEvent.keyDown(nextPath, { key: "Enter" });
    await waitFor(() => expect(currentPath()).toBe("C:\\fast"));
    await act(async () => resolveSlow({ ...localListing, path: "C:\\slow" }));
    expect(currentPath()).toBe("C:\\fast");
  });

  it("returns to navigation history rather than assuming the parent folder", async () => {
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const path = openPath();
    fireEvent.change(path, { target: { value: "D:\\other" } });
    fireEvent.keyDown(path, { key: "Enter" });
    await waitFor(() => expect(currentPath()).toBe("D:\\other"));
    const body = screen.getAllByRole("listbox")[0]!;
    fireEvent.keyDown(body, { key: "ArrowLeft", altKey: true });
    await waitFor(() => expect(currentPath()).toBe("C:\\work"));
    fireEvent.keyDown(body, { key: "ArrowRight", altKey: true });
    await waitFor(() => expect(currentPath()).toBe("D:\\other"));
  });

  it("contracts an extended keyboard selection using its cursor", async () => {
    render(<SftpPage sessionId="session-1" />);
    fireEvent.click((await screen.findByText("notes.txt")).closest(".sftp-row")!);
    const body = screen.getAllByRole("listbox")[0]!;
    fireEvent.keyDown(body, { key: "ArrowUp", shiftKey: true });
    expect(within(body).getAllByRole("option", { selected: true })).toHaveLength(2);
    fireEvent.keyDown(body, { key: "ArrowDown", shiftKey: true });
    expect(within(body).getAllByRole("option", { selected: true })).toHaveLength(1);
  });

  it("keeps an inline rename focused when its input is clicked", async () => {
    render(<SftpPage sessionId="session-1" />);
    fireEvent.click((await screen.findByText("notes.txt")).closest(".sftp-row")!);
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "F2" });
    const input = screen.getByDisplayValue("notes.txt");
    fireEvent.click(input);
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "bad/name" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(fsMock.rename).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("bad/name")).toBeTruthy();
  });

  it("accepts the same MIME type written by a file drag", async () => {
    render(<SftpPage sessionId="session-1" />);
    const row = (await screen.findByText("notes.txt")).closest(".sftp-row")!;
    const store: Record<string, string> = {};
    const dataTransfer = {
      types: [DRAG_MIME],
      setData: (key: string, value: string) => {
        store[key] = value;
      },
      getData: (key: string) => store[key] ?? "",
    };
    fireEvent.dragStart(row, { dataTransfer });
    const remote = screen.getAllByRole("listbox")[1]!;
    fireEvent.dragOver(remote, { dataTransfer });
    expect(remote.classList.contains("is-drop")).toBe(true);
    fireEvent.drop(remote, { dataTransfer });
    await waitFor(() =>
      expect(fsMock.transfer).toHaveBeenCalledWith(
        { kind: "local" },
        "C:\\work\\notes.txt",
        { kind: "remote", sessionId: "session-1" },
        "/srv/app/notes.txt",
        false,
        false,
      ),
    );
  });

  it("accepts a same-document drag when WebKit omits the custom MIME type", async () => {
    render(<SftpPage sessionId="session-1" />);
    const row = (await screen.findByText("notes.txt")).closest(".sftp-row")!;
    const store: Record<string, string> = {};
    const sourceTransfer = {
      types: [] as string[],
      setData: (key: string, value: string) => (store[key] = value),
      getData: (key: string) => store[key] ?? "",
    };
    fireEvent.dragStart(row, { dataTransfer: sourceTransfer });
    const remote = screen.getAllByRole("listbox")[1]!;
    const dropTransfer = { types: [] as string[], getData: () => "" };
    fireEvent.dragOver(remote, { dataTransfer: dropTransfer });
    fireEvent.drop(remote, { dataTransfer: dropTransfer });
    await waitFor(() =>
      expect(fsMock.transfer).toHaveBeenCalledWith(
        { kind: "local" },
        "C:\\work\\notes.txt",
        { kind: "remote", sessionId: "session-1" },
        "/srv/app/notes.txt",
        false,
        false,
      ),
    );
  });

  it("downloads a remote drag into the local pane when the custom MIME type is omitted", async () => {
    render(<SftpPage sessionId="session-1" />);
    const remoteRow = (await screen.findByText("readme.md")).closest(".sftp-row")!;
    const store: Record<string, string> = {};
    const sourceTransfer = {
      types: [] as string[],
      setData: (key: string, value: string) => (store[key] = value),
      getData: (key: string) => store[key] ?? "",
    };
    fireEvent.dragStart(remoteRow, { dataTransfer: sourceTransfer });
    const local = screen.getAllByRole("listbox")[0]!;
    const dropTransfer = { types: [] as string[], getData: () => "" };
    fireEvent.dragOver(local, { dataTransfer: dropTransfer });
    fireEvent.drop(local, { dataTransfer: dropTransfer });
    await waitFor(() =>
      expect(fsMock.transfer).toHaveBeenCalledWith(
        { kind: "remote", sessionId: "session-1" },
        "/srv/app/readme.md",
        { kind: "local" },
        "C:\\work\\readme.md",
        false,
        false,
      ),
    );
  });

  it("shows a background task for a move within the same remote filesystem", async () => {
    fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) => {
      if (source.kind === "remote")
        return {
          path: path ?? "/srv/app",
          entries: [
            ...remoteListing.entries,
            {
              name: "archive",
              path: "/srv/archive",
              isDir: true,
              isHidden: false,
              size: 0,
              modified: null,
              permissions: null,
            },
          ],
        };
      return localListing;
    });
    let release!: () => void;
    fsMock.rename.mockImplementation(() => new Promise<void>((resolve) => (release = resolve)));
    render(<SftpPage sessionId="session-1" />);
    const remoteRow = (await screen.findAllByText("readme.md"))[0]!.closest(
      ".sftp-row",
    ) as HTMLElement;
    fireEvent.click(remoteRow);
    const store: Record<string, string> = {};
    const dataTransfer = {
      types: [DRAG_MIME],
      setData: (key: string, value: string) => (store[key] = value),
      getData: (key: string) => store[key] ?? "",
      effectAllowed: "copyMove",
      dropEffect: "copy",
    };
    fireEvent.dragStart(remoteRow, { dataTransfer });
    const archiveRow = screen
      .getAllByText("archive")
      .find((node) => node.closest(".sftp-row"))!
      .closest(".sftp-row")!;
    fireEvent.dragOver(archiveRow, { dataTransfer });
    fireEvent.drop(archiveRow, { dataTransfer });
    await waitFor(() => expect(fsMock.rename).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        useBackgroundTasks.getState().items.some((item) => item.title.includes("Moving")),
      ).toBe(true),
    );
    await act(async () => release());
  });

  it("retains a cut selection when its move fails", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "C:\\elsewhere\\move.txt", name: "move.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    fsMock.rename.mockRejectedValue(new Error("Permission denied"));
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.rename).toHaveBeenCalled());
    expect(useFileClipboard.getState().clip).toBe(clip);
  });

  it("keeps a cross-drive cut until the background move completes", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "D:\\elsewhere\\move.txt", name: "move.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() =>
      expect(fsMock.transfer).toHaveBeenCalledWith(
        { kind: "local" },
        "D:\\elsewhere\\move.txt",
        { kind: "local" },
        "C:\\work\\move.txt",
        true,
        false,
      ),
    );
    expect(useFileClipboard.getState().clip).toBe(clip);
    act(() =>
      useTransfers.getState().apply({
        id: "transfer-1",
        direction: "transfer",
        name: "move.txt",
        transferred: 12,
        total: 12,
        status: "done",
        error: null,
      }),
    );
    await waitFor(() => expect(useFileClipboard.getState().clip).toBeNull());
    expect(fsMock.rename).not.toHaveBeenCalled();
  });

  it("keeps the cut completion callback when a transfer is paused and resumed", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "D:\\elsewhere\\move.txt", name: "move.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalled());
    act(() =>
      useTransfers.setState({
        items: [
          {
            id: "transfer-1",
            direction: "transfer",
            name: "move.txt",
            transferred: 4,
            total: 12,
            status: "paused",
            error: null,
            updatedAt: Date.now(),
          },
        ],
      }),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(useFileClipboard.getState().clip).toBe(clip);
    act(() =>
      useTransfers.getState().apply({
        id: "transfer-1",
        direction: "transfer",
        name: "move.txt",
        transferred: 12,
        total: 12,
        status: "done",
        error: null,
      }),
    );
    await waitFor(() => expect(useFileClipboard.getState().clip).toBeNull());
  });

  it("keeps the cut completion callback when a failed transfer is retried", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "D:\\elsewhere\\move.txt", name: "move.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalled());
    act(() =>
      useTransfers.getState().apply({
        id: "transfer-1",
        direction: "transfer",
        name: "move.txt",
        transferred: 4,
        total: 12,
        status: "failed",
        error: "network error",
      }),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(useFileClipboard.getState().clip).toBe(clip);
    act(() =>
      useTransfers.getState().apply({
        id: "transfer-1",
        direction: "transfer",
        name: "move.txt",
        transferred: 12,
        total: 12,
        status: "done",
        error: null,
      }),
    );
    await waitFor(() => expect(useFileClipboard.getState().clip).toBeNull());
  });

  it("clears the original cut after the file page closes and the move completes", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "D:\\elsewhere\\move.txt", name: "move.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalled());
    view.unmount();
    act(() =>
      useTransfers.getState().apply({
        id: "transfer-1",
        direction: "transfer",
        name: "move.txt",
        transferred: 12,
        total: 12,
        status: "done",
        error: null,
      }),
    );
    expect(useFileClipboard.getState().clip).toBeNull();
  });

  it("does not clear a newer clipboard selection when a previous move completes", async () => {
    const oldClip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "D:\\elsewhere\\move.txt", name: "move.txt", isDir: false }],
    };
    const newClip = {
      source: { kind: "local" } as FsSource,
      action: "copy" as const,
      items: [{ path: "C:\\work\\notes.txt", name: "notes.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip: oldClip });
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalled());
    view.unmount();
    useFileClipboard.setState({ clip: newClip });
    act(() =>
      useTransfers.getState().apply({
        id: "transfer-1",
        direction: "transfer",
        name: "move.txt",
        transferred: 12,
        total: 12,
        status: "done",
        error: null,
      }),
    );
    expect(useFileClipboard.getState().clip).toBe(newClip);
  });

  it("releases a move watcher when the original clipboard is replaced before any event", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "D:\\elsewhere\\move.txt", name: "move.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const subscribe = useTransfers.subscribe;
    const disposals: Array<ReturnType<typeof vi.fn>> = [];
    const spy = vi.spyOn(useTransfers, "subscribe").mockImplementation((listener) => {
      const unsubscribe = subscribe(listener);
      const dispose = vi.fn(unsubscribe);
      disposals.push(dispose);
      return dispose;
    });
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(disposals).toHaveLength(1));
    view.unmount();
    act(() => useFileClipboard.getState().set(null));
    expect(disposals[0]).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it("does not watch clipboard completion for a cross-drive copy", async () => {
    useFileClipboard.setState({
      clip: {
        source: { kind: "local" },
        action: "copy",
        items: [{ path: "D:\\elsewhere\\copy.txt", name: "copy.txt", isDir: false }],
      },
    });
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const spy = vi.spyOn(useTransfers, "subscribe");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    view.unmount();
  });

  it("removes only completed items from a multi-file cut in completion order", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [
        { path: "D:\\elsewhere\\one.txt", name: "one.txt", isDir: false },
        { path: "D:\\elsewhere\\two.txt", name: "two.txt", isDir: false },
      ],
    };
    fsMock.transfer.mockResolvedValueOnce("first").mockResolvedValueOnce("second");
    useFileClipboard.setState({ clip });
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledTimes(2));
    view.unmount();
    act(() =>
      useTransfers.getState().apply({
        id: "second",
        direction: "transfer",
        name: "two.txt",
        transferred: 1,
        total: 1,
        status: "done",
        error: null,
      }),
    );
    expect(useFileClipboard.getState().clip?.items.map((item) => item.name)).toEqual(["one.txt"]);
    act(() =>
      useTransfers.getState().apply({
        id: "first",
        direction: "transfer",
        name: "one.txt",
        transferred: 1,
        total: 1,
        status: "done",
        error: null,
      }),
    );
    expect(useFileClipboard.getState().clip).toBeNull();
  });

  it("retains a cross-drive cut when the background move is cancelled", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "D:\\elsewhere\\move.txt", name: "move.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalled());
    act(() =>
      useTransfers.getState().apply({
        id: "transfer-1",
        direction: "transfer",
        name: "move.txt",
        transferred: 0,
        total: 12,
        status: "cancelled",
        error: null,
      }),
    );
    act(() => domainEvents.filesChanged({ source: { kind: "local" }, origin: "native-transfer" }));
    await waitFor(() =>
      expect(
        fsMock.list.mock.calls.filter(([, path]) => path === "C:\\work").length,
      ).toBeGreaterThan(1),
    );
    expect(useFileClipboard.getState().clip).toBe(clip);
  });

  it("asks before replacing a target and preserves the cut source while awaiting confirmation", async () => {
    const clip = {
      source: { kind: "local" } as FsSource,
      action: "cut" as const,
      items: [{ path: "C:\\elsewhere\\notes.txt", name: "notes.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "v", ctrlKey: true });
    await waitFor(() => expect(useDialogs.getState().confirm).toHaveBeenCalled());
    expect(fsMock.rename).not.toHaveBeenCalled();
    expect(useFileClipboard.getState().clip).toBe(clip);
  });
});
