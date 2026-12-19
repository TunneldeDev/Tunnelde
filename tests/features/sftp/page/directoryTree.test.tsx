import "./support";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";

import { SftpPage } from "@/features/sftp/components/SftpPage";
import type { FileEntry, FsSource, Listing } from "@/lib/api/types";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useSettings } from "@/store/preferences/settings";
import { currentPath, editPath, fsMock, localListing, remoteListing, session } from "./support";

function folder(path: string): FileEntry {
  return {
    ...localListing.entries[1]!,
    name: path.split(/[\\/]/).at(-1)!,
    isDir: true,
    path,
  };
}

function listings(source: FsSource, path?: string | null): Listing {
  if (source.kind === "remote")
    return path && path !== remoteListing.path
      ? { path, entries: [] }
      : { ...remoteListing, entries: [...remoteListing.entries, folder("/srv/app/logs")] };
  if (!path || path === localListing.path)
    return {
      ...localListing,
      entries: [...localListing.entries, folder("C:\\work\\.private")],
    };
  if (path === "C:\\") return { path, entries: [folder("C:\\work"), folder("C:\\archive")] };
  if (path === "C:\\work\\src") return { path, entries: [folder(path + "\\tests")] };
  return { path, entries: [] };
}

async function setup() {
  fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) =>
    listings(source, path),
  );
  const page = render(<SftpPage sessionId={session.id} />);
  await screen.findByText("notes.txt");
  await screen.findByText("readme.md");
  return page;
}

function toggle(index = 0) {
  fireEvent.click(screen.getAllByRole("button", { name: "Directory tree" })[index]!);
}

const calls = (path: string) => fsMock.list.mock.calls.filter(([, target]) => target === path);

function pendingListing() {
  let resolve!: (value: Listing) => void;
  const promise = new Promise<Listing>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

it("expands local folders lazily, preserving selection and keeping list filters separate", async () => {
  await setup();
  expect(screen.queryByRole("tree")).toBeNull();
  expect(fsMock.list).toHaveBeenCalledTimes(2);
  const list = screen.getAllByRole("listbox")[0]!;
  fireEvent.click(within(list).getByText("notes.txt"));
  toggle();
  const tree = within(screen.getByRole("tree"));
  await tree.findByRole("treeitem", { name: "archive" });
  expect(tree.getByRole("treeitem", { selected: true }).title).toBe("C:\\work");
  expect(tree.queryByText("notes.txt")).toBeNull();
  expect(tree.queryByText(".private")).toBeNull();
  expect(calls("C:\\work")).toHaveLength(0);
  expect(calls("C:\\work\\src")).toHaveLength(0);
  fireEvent.click(tree.getByRole("button", { name: "Expand src" }));
  await tree.findByText("tests");
  expect(calls("C:\\work\\src")).toHaveLength(1);
  expect(calls("C:\\work\\src\\tests")).toHaveLength(0);
  fireEvent.click(tree.getByRole("button", { name: "Collapse src" }));
  expect(tree.queryByText("tests")).toBeNull();
  expect(currentPath()).toBe("C:\\work");
  expect(within(list).getByRole("option", { selected: true }).textContent).toContain("notes.txt");
  fireEvent.keyDown(list, { key: "h", ctrlKey: true });
  expect(tree.getByText(".private")).toBeTruthy();
  fireEvent.click(tree.getByText("src"));
  await waitFor(() => expect(currentPath()).toBe("C:\\work\\src"));
  expect(tree.getByRole("treeitem", { selected: true }).title).toBe("C:\\work\\src");
  expect(within(list).queryByRole("option", { selected: true })).toBeNull();
  fireEvent.click(screen.getAllByRole("button", { name: "Back" })[0]!);
  await waitFor(() =>
    expect(tree.getByRole("treeitem", { selected: true }).title).toBe("C:\\work"),
  );
  fireEvent.keyDown(editPath(0, "D:\\elsewhere\\.nested"), { key: "Enter" });
  await waitFor(() =>
    expect(tree.getByRole("treeitem", { selected: true }).title).toBe("D:\\elsewhere\\.nested"),
  );
  expect(tree.queryByText("work")).toBeNull();
  expect(tree.getByText("D:")).toBeTruthy();
});

it("uses the active remote session, keeps keyboard focus separate and returns to the file list", async () => {
  await setup();
  const list = screen.getAllByRole("listbox")[1]!;
  fireEvent.click(within(list).getByText("readme.md"));
  toggle(1);
  const tree = screen.getByRole("tree");
  const key = (key: string) => fireEvent.keyDown(tree, { key });
  const active = () => document.getElementById(tree.getAttribute("aria-activedescendant")!)!;
  await waitFor(() => expect(within(tree).queryByText("Loading…")).toBeNull());
  key("Home");
  expect(active().title).toBe("/");
  key("ArrowRight");
  expect(active().title).toBe("/srv");
  key("ArrowDown");
  expect(active().title).toBe("/srv/app");
  key(" ");
  expect(within(tree).queryByText("logs")).toBeNull();
  key("ArrowRight");
  key("End");
  expect(active().title).toBe("/srv/app/logs");
  key("ArrowLeft");
  expect(active().title).toBe("/srv/app");
  key("ArrowDown");
  key("Delete");
  expect(fsMock.remove).not.toHaveBeenCalled();
  expect(within(list).getByRole("option", { selected: true })).toBeTruthy();
  key("Enter");
  await waitFor(() => expect(currentPath(1)).toBe("/srv/app/logs"));
  expect(currentPath()).toBe("C:\\work");
  expect(fsMock.list).toHaveBeenCalledWith(
    { kind: "remote", sessionId: session.id },
    "/srv/app/logs",
  );
  expect(await within(tree).findByText("No subfolders")).toBeTruthy();
  key("Escape");
  expect(list.contains(document.activeElement)).toBe(true);
});

it("shows a branch failure and retries without losing the current folder or opening a file", async () => {
  await setup();
  toggle();
  const tree = within(screen.getByRole("tree"));
  await tree.findByText("archive");
  fsMock.list.mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(tree.getByRole("button", { name: "Expand src" }));
  expect((await tree.findByRole("alert")).textContent).toContain("Permission denied");
  expect(currentPath()).toBe("C:\\work");
  fireEvent.click(tree.getByRole("button", { name: "Retry" }));
  expect(await tree.findByText("tests")).toBeTruthy();
  expect(tree.queryByRole("alert")).toBeNull();
  expect(calls("C:\\work\\src")).toHaveLength(2);
});

it("coalesces pending expansion and rejects stale branches across refresh and source changes", async () => {
  await setup();
  toggle();
  const tree = within(screen.getByRole("tree"));
  await tree.findByText("archive");
  const src = "C:\\work\\src";
  const old = pendingListing();
  fsMock.list.mockReturnValueOnce(old.promise);
  fireEvent.click(tree.getByRole("button", { name: "Expand src" }));
  expect(tree.getByText("Loading…")).toBeTruthy();
  fireEvent.click(tree.getByRole("button", { name: "Collapse src" }));
  fireEvent.click(tree.getByRole("button", { name: "Expand src" }));
  expect(calls(src)).toHaveLength(1);
  fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0]!);
  await waitFor(() => expect(calls("C:\\work")).toHaveLength(1));
  await act(async () => old.resolve({ path: src, entries: [folder(src + "\\obsolete")] }));
  await tree.findByText("tests");
  expect(tree.queryByText("obsolete")).toBeNull();
  const late = pendingListing();
  fsMock.list.mockReturnValueOnce(late.promise);
  fireEvent.click(tree.getByRole("button", { name: "Expand archive" }));
  fireEvent.click(screen.getAllByRole("button", { name: "Source" })[0]!);
  fireEvent.click(
    within(screen.getByRole("listbox", { name: "Source" })).getByRole("option", {
      name: session.title,
    }),
  );
  await waitFor(() => expect(currentPath()).toBe("/srv/app"));
  toggle();
  await act(async () =>
    late.resolve({ path: "C:\\archive", entries: [folder("C:\\archive\\late")] }),
  );
  const remote = within(screen.getByRole("tree"));
  await remote.findByText("logs");
  expect(remote.queryByText("late")).toBeNull();
  expect(remote.queryByText("archive")).toBeNull();
});

it("shares prefetched folders and restores visibility without persisting tree paths", async () => {
  const first = await setup();
  act(() =>
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, preloadDirs: true, preloadCount: 1 } }),
  );
  await waitFor(() => expect(calls("C:\\work\\src")).toHaveLength(1));
  toggle();
  const tree = within(screen.getByRole("tree"));
  fireEvent.click(tree.getByRole("button", { name: "Expand src" }));
  await tree.findByText("tests");
  expect(calls("C:\\work\\src")).toHaveLength(1);
  first.unmount();
  await setup();
  const restored = within(screen.getByRole("tree"));
  expect(restored.getByRole("button", { name: "Expand src" })).toBeTruthy();
  expect(restored.queryByText("tests")).toBeNull();
  toggle();
  expect(screen.queryByRole("tree")).toBeNull();
});
