import "./support";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "@/i18n/i18n";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import type { FileEntry, FsSource } from "@/lib/api/types";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

import { useSettings } from "@/store/preferences/settings";

import { fsMock, localListing, remoteListing } from "./support";

describe("SftpPage preloading", () => {
  const viewFolders = [
    { name: ".secret", isHidden: true, size: 0, modified: 0 },
    { name: "folder10", isHidden: false, size: 10, modified: 10 },
    { name: "folder2", isHidden: false, size: 2, modified: 2 },
  ].map((entry): FileEntry => ({
    ...entry,
    path: `C:\\work\\${entry.name}`,
    isDir: true,
    permissions: null,
  }));
  const mockViewFolders = () =>
    fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) =>
      source.kind === "local"
        ? { path: path ?? localListing.path, entries: path ? [] : viewFolders }
        : { path: path ?? remoteListing.path, entries: [] },
    );

  it("warms the parent and child folders when the setting is on", async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, preloadDirs: true } });
    render(<SftpPage sessionId="session-1" />);

    await screen.findByText("notes.txt");
    await waitFor(() => {
      expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\");
      expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\src");
    });
  });

  it("stays lazy when the setting is off", async () => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, preloadDirs: false } });
    render(<SftpPage sessionId="session-1" />);

    await screen.findByText("notes.txt");
    expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "C:\\");
  });

  it("suppresses speculative directory requests in lightweight mode and resumes them live", async () => {
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, preloadDirs: true, lightweightMode: true },
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "C:\\");
    act(() =>
      useSettings.setState({
        settings: { ...DEFAULT_SETTINGS, preloadDirs: true, lightweightMode: false },
      }),
    );
    await waitFor(() => expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\"));
  });

  it.each(["name", "size", "modified"] as const)(
    "prioritizes visible %s order and changes targets without reloading the open directory",
    async (sortBy) => {
      mockViewFolders();
      useSettings.setState({
        settings: { ...DEFAULT_SETTINGS, preloadDirs: true, preloadCount: 1, filesSortBy: sortBy },
      });
      render(<SftpPage sessionId="session-1" />);
      await waitFor(() =>
        expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\folder2"),
      );
      expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\.secret");
      expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\folder10");
      fireEvent.click(screen.getAllByRole("button", { name: "View options" })[0]!);
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "Descending" }));
      await waitFor(() =>
        expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\folder10"),
      );
      expect(fsMock.list.mock.calls.filter(([, path]) => path === null)).toHaveLength(2);
      expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, localListing.path);
    },
  );

  it("updates preload targets when hidden directories become visible without reloading the current directory", async () => {
    mockViewFolders();
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, preloadDirs: true, preloadCount: 1 } });
    render(<SftpPage sessionId="session-1" />);
    await waitFor(() =>
      expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\folder2"),
    );
    expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\.secret");
    fireEvent.keyDown(screen.getAllByRole("listbox")[0]!, { key: "h", ctrlKey: true });
    await waitFor(() =>
      expect(fsMock.list).toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\.secret"),
    );
    expect(fsMock.list.mock.calls.filter(([, path]) => path === null)).toHaveLength(2);
    expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, localListing.path);
  });

  it.each([0, 5])("preloads exactly the parent plus %i children", async (count) => {
    const entries = Array.from({ length: 7 }, (_, index): FileEntry => ({
      name: `folder${index}`,
      path: `C:\\work\\folder${index}`,
      isDir: true,
      isHidden: false,
      size: 0,
      modified: null,
      permissions: null,
    }));
    fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) =>
      source.kind === "local"
        ? { path: path ?? localListing.path, entries: path ? [] : entries }
        : { path: path ?? remoteListing.path, entries: [] },
    );
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, preloadDirs: true, preloadCount: count },
    });
    render(<SftpPage sessionId="session-1" />);
    await waitFor(() =>
      expect(
        fsMock.list.mock.calls.filter(([source, path]) => source.kind === "local" && path),
      ).toHaveLength(count + 1),
    );
    const paths = fsMock.list.mock.calls
      .filter(([source, path]) => source.kind === "local" && path)
      .map(([, path]) => path);
    expect(paths).toEqual(["C:\\", ...entries.slice(0, count).map((entry) => entry.path)]);
  });
});
