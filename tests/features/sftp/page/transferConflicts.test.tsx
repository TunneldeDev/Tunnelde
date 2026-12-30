import "./support";

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";

import { ConfirmDialogHost } from "@/components/ui/overlay/ConfirmDialogHost";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import type { FileEntry, FsSource } from "@/lib/api/types";
import { DRAG_MIME, joinPath, separatorFor } from "@/lib/files/dnd";
import { useBackgroundTasks } from "@/lib/tasks/background";
import { useFileClipboard } from "@/store/files/fileClipboard";
import { useTransfers } from "@/store/files/transfers";
import { useDialogs } from "@/store/ui/dialogs";
import { useToasts } from "@/store/ui/toasts";

import { fsMock, listingFor } from "./support";

const local = { kind: "local" } as const;
const remote = { kind: "remote", sessionId: "session-1" } as const;
const localPath = "C:\\work";
const remotePath = "/srv/app";
const confirm = useDialogs.getState().confirm;
const skipLabel = "Skip existing and continue";

beforeEach(() => {
  useDialogs.setState({ confirm });
});

afterEach(() => {
  useDialogs.getState().close();
  for (const item of useToasts.getState().items) useToasts.getState().dismiss(item.id);
});

function entry(source: FsSource, directory: string, name: string, isDir = false): FileEntry {
  return {
    name,
    path: joinPath(directory, name, separatorFor(source, directory)),
    isDir,
    isHidden: false,
    size: isDir ? 0 : 12,
    modified: null,
    permissions: null,
  };
}

function mockBatch(
  source: FsSource,
  names: string[],
  destinationEntries: ReadonlyMap<string, string>,
) {
  fsMock.list.mockImplementation(async (location: FsSource) => {
    const directory = location.kind === "local" ? localPath : remotePath;
    return {
      path: directory,
      entries: (location.kind === source.kind ? names : [...destinationEntries.keys()]).map(
        (name) => entry(location, directory, name),
      ),
    };
  });
}

function renderPage() {
  return render(
    <>
      <SftpPage sessionId="session-1" />
      <ConfirmDialogHost />
    </>,
  );
}

async function transferSelection(direction: "Upload" | "Download", firstName: string) {
  const sourcePane = screen.getAllByRole("listbox")[direction === "Upload" ? 0 : 1]!;
  await within(sourcePane).findByText(firstName);
  fireEvent.keyDown(sourcePane, { key: "a", ctrlKey: true });
  const button = screen.getByRole("button", { name: direction });
  fireEvent.click(button);
  return screen.findByRole("dialog", { name: "Items with the same name" });
}

function paste(pane = 0) {
  fireEvent.keyDown(screen.getAllByRole("listbox")[pane]!, { key: "v", ctrlKey: true });
  return screen.findByRole("dialog", { name: "Items with the same name" });
}

it.each([
  ["Upload", local, localPath, remote, remotePath],
  ["Download", remote, remotePath, local, localPath],
] as const)(
  "skips only the three existing targets in a ten-item %s and queues a seven-item batch",
  async (direction, source, sourceDirectory, target, destination) => {
    const names = Array.from({ length: 10 }, (_, index) => "file-" + (index + 1) + ".txt");
    const conflicts = new Map([0, 3, 9].map((index) => [names[index]!, "existing"]));
    mockBatch(source, names, conflicts);
    renderPage();

    const dialog = await transferSelection(direction, names[0]!);
    expect(dialog.textContent).toContain("file-1.txt, file-4.txt, file-10.txt");
    expect(dialog.textContent).toContain("Matching items: 3. Other items: 7.");
    expect(fsMock.transfer).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: skipLabel })));

    const remaining = names.filter((name) => !conflicts.has(name));
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledTimes(remaining.length));
    const batch = { id: expect.any(String), count: 7 };
    for (const name of remaining) {
      expect(fsMock.transfer).toHaveBeenCalledWith(
        source,
        entry(source, sourceDirectory, name).path,
        target,
        entry(target, destination, name).path,
        false,
        false,
        batch,
      );
    }
    expect(new Set(fsMock.transfer.mock.calls.map((call) => call[6].id)).size).toBe(1);
    expect(useToasts.getState().items).toEqual([
      expect.objectContaining({
        message: "Existing items skipped: 3. Items to process: 7.",
        variant: "info",
      }),
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
);

it("replaces the shown conflict and preserves a file created while the dialog is open", async () => {
  const destination = new Map([["reviewed.txt", "old"]]);
  mockBatch(local, ["reviewed.txt", "late.txt", "new.txt"], destination);
  fsMock.transfer.mockImplementation(
    async (_source, _from, _target, to: string, _move, overwrite: boolean) => {
      const name = to.slice(remotePath.length + 1);
      if (destination.has(name) && !overwrite) throw new Error("Destination already exists");
      destination.set(name, "incoming");
      return name;
    },
  );
  renderPage();

  const dialog = await transferSelection("Upload", "reviewed.txt");
  expect(dialog.textContent).toContain("Already in /srv/app: reviewed.txt.");
  expect(dialog.textContent).not.toContain("late.txt");
  destination.set("late.txt", "created after review");
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Replace" })));

  await waitFor(() =>
    expect(useToasts.getState().items).toContainEqual(
      expect.objectContaining({ message: "Destination already exists", variant: "error" }),
    ),
  );
  const approvals = new Map(fsMock.transfer.mock.calls.map((call) => [call[3], call[5]]));
  expect(approvals).toEqual(
    new Map([
      ["/srv/app/reviewed.txt", true],
      ["/srv/app/late.txt", false],
      ["/srv/app/new.txt", false],
    ]),
  );
  expect(destination).toEqual(
    new Map([
      ["reviewed.txt", "incoming"],
      ["late.txt", "created after review"],
      ["new.txt", "incoming"],
    ]),
  );
});

it.each(["Cancel", skipLabel])(
  "leaves an all-conflicting cut in place after choosing %s",
  async (action) => {
    const clip = {
      source: local,
      action: "cut" as const,
      items: [entry(local, "C:\\source", "notes.txt"), entry(local, "C:\\source", "src", true)],
    };
    useFileClipboard.setState({ clip });
    renderPage();
    await screen.findByText("notes.txt");
    const dialog = await paste();
    expect(dialog.textContent).toContain("Matching items: 2. Other items: 0.");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: action })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(useFileClipboard.getState().clip).toBe(clip);
    expect(fsMock.rename).not.toHaveBeenCalled();
    expect(fsMock.copy).not.toHaveBeenCalled();
    expect(fsMock.transfer).not.toHaveBeenCalled();
    expect(fsMock.remove).not.toHaveBeenCalled();
    expect(useToasts.getState().items).toEqual(
      action === "Cancel"
        ? []
        : [
            expect.objectContaining({
              message: "Existing items skipped: 2. Items to process: 0.",
              variant: "info",
            }),
          ],
    );
  },
);

it("keeps skipped and failed cuts and reports progress for only attempted remote moves", async () => {
  const names = ["readme.md", "first.txt", "failed.txt"];
  useFileClipboard.setState({
    clip: {
      source: remote,
      action: "cut",
      items: names.map((name) => entry(remote, "/archive", name)),
    },
  });
  let rejectMove!: (reason: Error) => void;
  const pending = new Promise<void>((_resolve, reject) => (rejectMove = reject));
  fsMock.rename.mockResolvedValueOnce(undefined).mockImplementationOnce(() => pending);
  const initialTasks = new Set(useBackgroundTasks.getState().items.map((task) => task.id));
  const task = () => useBackgroundTasks.getState().items.find((item) => !initialTasks.has(item.id));
  renderPage();
  await screen.findByText("readme.md");
  const dialog = await paste(1);
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: skipLabel })));

  await waitFor(() => expect(fsMock.rename).toHaveBeenCalledTimes(2));
  expect(fsMock.rename.mock.calls).toEqual([
    [remote, "/archive/first.txt", "/srv/app/first.txt", false],
    [remote, "/archive/failed.txt", "/srv/app/failed.txt", false],
  ]);
  expect(task()).toMatchObject({
    status: "running",
    progress: { completed: 1, total: 2, unit: "items" },
  });
  await act(async () => rejectMove(new Error("Permission denied")));

  expect(task()).toMatchObject({
    status: "attention",
    progress: { completed: 1, total: 2, unit: "items" },
  });
  expect(useFileClipboard.getState().clip?.items.map(({ name }) => name)).toEqual([
    "readme.md",
    "failed.txt",
  ]);
  expect(useToasts.getState().items.map(({ message, variant }) => [message, variant])).toEqual([
    ["Existing items skipped: 1. Items to process: 2.", "info"],
    ["Permission denied", "error"],
  ]);
  expect(fsMock.remove).not.toHaveBeenCalled();
});

it("leaves skipped cross-filesystem cuts in the clipboard when other transfers settle", async () => {
  const names = ["readme.md", "moved.txt", "failed.txt", "unavailable.txt"];
  useFileClipboard.setState({
    clip: {
      source: local,
      action: "cut",
      items: names.map((name) => entry(local, localPath, name)),
    },
  });
  fsMock.transfer
    .mockResolvedValueOnce("moved")
    .mockResolvedValueOnce("failed")
    .mockRejectedValueOnce(new Error("Could not start transfer"));
  renderPage();
  await screen.findByText("readme.md");
  const dialog = await paste(1);
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: skipLabel })));

  await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledTimes(3));
  expect(
    fsMock.transfer.mock.calls.map((call) => [call[3], call[4], call[5], call[6].count]),
  ).toEqual([
    ["/srv/app/moved.txt", true, false, 3],
    ["/srv/app/failed.txt", true, false, 3],
    ["/srv/app/unavailable.txt", true, false, 3],
  ]);
  act(() => {
    for (const status of ["failed", "done"] as const) {
      const id = status === "done" ? "moved" : "failed";
      useTransfers.getState().apply({
        id,
        direction: "transfer",
        name: id + ".txt",
        transferred: status === "done" ? 12 : 0,
        total: 12,
        status,
        error: status === "done" ? null : "Permission denied",
      });
    }
  });
  expect(useFileClipboard.getState().clip?.items.map(({ name }) => name)).toEqual([
    "readme.md",
    "failed.txt",
    "unavailable.txt",
  ]);
  expect(useToasts.getState().items.map(({ message, variant }) => [message, variant])).toEqual([
    ["Existing items skipped: 1. Items to process: 3.", "info"],
    ["Could not start transfer", "error"],
  ]);
});

it("reports a listing failure and performs no operations without a conflict check", async () => {
  renderPage();
  const sourcePane = screen.getAllByRole("listbox")[0]!;
  const row = (await within(sourcePane).findByText("notes.txt")).closest(".sftp-row")!;
  fireEvent.click(row);
  fsMock.list.mockRejectedValueOnce(new Error("Cannot read destination"));
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));

  await waitFor(() =>
    expect(useToasts.getState().items).toContainEqual(
      expect.objectContaining({ message: "Cannot read destination", variant: "error" }),
    ),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fsMock.transfer).not.toHaveBeenCalled();
});

it("skips an existing item when dragging a selection into a folder whose listing resolves an alias", async () => {
  const folder = entry(remote, remotePath, "archive", true);
  const first = entry(remote, remotePath, "readme.md");
  const second = entry(remote, remotePath, "next.txt");
  fsMock.list.mockImplementation(async (source: FsSource, path?: string) => {
    if (source.kind === "local") return listingFor(source);
    if (path === folder.path) {
      return { path: "/backup", entries: [entry(remote, "/backup", first.name)] };
    }
    return { path: remotePath, entries: [folder, first, second] };
  });
  renderPage();
  const row = (await screen.findByText(first.name)).closest(".sftp-row")!;
  fireEvent.click(row);
  fireEvent.click(screen.getByText(second.name).closest(".sftp-row")!, { ctrlKey: true });
  const data = new Map<string, string>();
  const dataTransfer = {
    types: [DRAG_MIME],
    setData: (key: string, value: string) => data.set(key, value),
    getData: (key: string) => data.get(key) ?? "",
  };
  fireEvent.dragStart(row, { dataTransfer });
  fireEvent.drop(screen.getByText(folder.name).closest(".sftp-row")!, { dataTransfer });
  const dialog = await screen.findByRole("dialog", { name: "Items with the same name" });
  expect(dialog.textContent).toContain("Already in /srv/app/archive: readme.md.");
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: skipLabel })));

  await waitFor(() =>
    expect(fsMock.rename).toHaveBeenCalledExactlyOnceWith(
      remote,
      second.path,
      "/srv/app/archive/next.txt",
      false,
    ),
  );
  expect(fsMock.transfer).not.toHaveBeenCalled();
});
