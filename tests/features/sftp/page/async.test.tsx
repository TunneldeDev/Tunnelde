import "./support";

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { describe, expect, it } from "vitest";

import "@/i18n/i18n";

import { SftpPage } from "@/features/sftp/components/SftpPage";

import type { FsSource } from "@/lib/api/types";

import { useTransfers } from "@/store/files/transfers";

import { useFileClipboard } from "@/store/files/fileClipboard";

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
        expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
      ),
    );
  });
});
