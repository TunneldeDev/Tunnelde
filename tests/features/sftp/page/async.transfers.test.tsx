import "./support";

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { describe, expect, it, vi } from "vitest";

import "@/i18n/i18n";

import { SftpPage } from "@/features/sftp/components/SftpPage";

import type { FsSource } from "@/lib/api/types";

import { useDialogs } from "@/store/ui/dialogs";

import { useTransfers } from "@/store/files/transfers";

import { useBackgroundTasks } from "@/lib/tasks/background";

import { useFileClipboard } from "@/store/files/fileClipboard";

import { DRAG_MIME } from "@/lib/files/dnd";

import { domainEvents } from "@/lib/events/domain";

import { fsMock, localListing, remoteListing } from "./support";
describe("SftpPage asynchronous interactions", () => {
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
        expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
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
        expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
      ),
    );
  });

  it("shows a background task for a move within the same remote filesystem", async () => {
    fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) => {
      if (source.kind === "remote" && path === "/srv/app/archive") return { path, entries: [] };
      if (source.kind === "remote")
        return {
          path: path ?? "/srv/app",
          entries: [
            ...remoteListing.entries,
            {
              name: "archive",
              path: "/srv/app/archive",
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
        expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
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
