import { fireEvent, within } from "@testing-library/react";
import { beforeEach, vi } from "vitest";

const { fsMock } = vi.hoisted(() => ({
  fsMock: {
    list: vi.fn(),
    history: vi.fn(),
    undo: vi.fn(),
    forget: vi.fn(),
    mkdir: vi.fn(),
    createFile: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    copy: vi.fn(),
    transfer: vi.fn(),
    openLocal: vi.fn(),
    home: vi.fn(),
    readText: vi.fn(),
    writeText: vi.fn(),
  },
}));

vi.mock("@/lib/files/fs", () => ({
  fs: fsMock,
  LOCAL_SOURCE: { kind: "local" },
  sourceKey: (source: { kind: string; sessionId?: string }) =>
    source.kind === "local" ? "local" : `remote:${source.sessionId}`,
  canEdit: () => false,
}));

import "@/i18n/i18n";

import type { FsSource, SshSession } from "@/lib/api/types";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useDialogs } from "@/store/ui/dialogs";
import { useHosts } from "@/store/hosts/hosts";
import { useSettings } from "@/store/preferences/settings";
import { useSsh } from "@/store/session/ssh";
import { useTransfers } from "@/store/files/transfers";

import { useWorkspace } from "@/store/workspace";
import { useFileClipboard } from "@/store/files/fileClipboard";

import { useFileHighlights } from "@/store/files/fileHighlights";

import { usePlugins } from "@/store/plugins";

const session: SshSession = {
  id: "session-1",
  hostId: "host-1",
  title: "web-01",
  address: "root@10.0.0.5:22",
  cols: 120,
  rows: 32,
  connectedAt: 1,
};

const localListing = {
  path: "C:\\work",
  entries: [
    {
      name: "notes.txt",
      path: "C:\\work\\notes.txt",
      isDir: false,
      isHidden: false,
      size: 12,
      modified: null,
      permissions: null,
    },
    {
      name: "src",
      path: "C:\\work\\src",
      isDir: true,
      isHidden: false,
      size: 0,
      modified: null,
      permissions: null,
    },
  ],
};

const remoteListing = {
  path: "/srv/app",
  entries: [
    {
      name: "readme.md",
      path: "/srv/app/readme.md",
      isDir: false,
      isHidden: false,
      size: 20,
      modified: null,
      permissions: null,
    },
  ],
};

const listingFor = (source: FsSource) => (source.kind === "local" ? localListing : remoteListing);

beforeEach(() => {
  // jsdom lacks layout. Give file drop events a client area unless a test
  // supplies its own scrolled or clipped bounds.
  const scroll =
    ".sftp-details .sftp-pane__scroll, .sftp-miller, .sftp-miller__column .sftp-pane__body";
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) {
    return this.matches(scroll) ? 1500 : 0;
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
    return this.matches(scroll) ? 900 : 0;
  });
  localStorage.clear();
  fsMock.list.mockReset();
  fsMock.history.mockReset().mockResolvedValue([]);
  fsMock.undo.mockReset().mockResolvedValue(undefined);
  fsMock.forget.mockReset().mockResolvedValue(undefined);
  fsMock.rename.mockReset().mockResolvedValue(undefined);
  fsMock.createFile.mockReset().mockResolvedValue(undefined);
  fsMock.mkdir.mockReset().mockResolvedValue(undefined);
  fsMock.transfer.mockReset().mockResolvedValue("transfer-1");
  fsMock.openLocal.mockReset().mockResolvedValue(undefined);
  fsMock.copy.mockReset().mockResolvedValue(undefined);
  fsMock.remove.mockReset().mockResolvedValue(undefined);
  fsMock.list.mockImplementation(async (source: FsSource, path?: string | null) => {
    const listing = listingFor(source);
    return path ? { ...listing, path } : listing;
  });

  usePlugins.setState({ items: [] });
  useSsh.setState({ sessions: [session] });
  useHosts.setState({ hosts: [] });
  useDialogs.setState({ confirm: vi.fn(), openConnect: vi.fn() });
  useWorkspace.setState({ openEditor: vi.fn(), openLocalEditor: vi.fn() });
  useTransfers.setState({ items: [] });
  useFileClipboard.setState({ clip: null });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, preloadDirs: false } });
  useFileHighlights.setState({ revision: -1, bySource: new Map() });
});

function openPath(index = 0): HTMLInputElement {
  const pane = document.querySelectorAll<HTMLElement>(".sftp-pane")[index]!;
  const existing = within(pane).queryByRole("textbox", { name: "Path" });
  if (existing) return existing as HTMLInputElement;
  fireEvent.click(within(pane).getByRole("button", { name: "Edit path" }));
  return within(pane).getByRole("textbox", { name: "Path" }) as HTMLInputElement;
}
function currentPath(index = 0): string | null {
  const pane = document.querySelectorAll(".sftp-pane")[index]!;
  return pane.querySelector('[aria-current="location"]')?.getAttribute("title") ?? null;
}

function editPath(index: number, value: string): HTMLInputElement {
  const input = openPath(index);
  fireEvent.change(input, { target: { value } });
  return input;
}

function resizePointer(type: string, clientX: number, pointerId = 1, button = 0) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX,
    button,
    buttons: type === "pointermove" ? 1 : 0,
  });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  return event;
}

function columnPositions(pane: HTMLElement) {
  pane.querySelectorAll<HTMLElement>(".sftp-columns th").forEach((header, index) => {
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue({
      left: 100 + index * 100,
      right: 200 + index * 100,
      width: 100,
      top: 0,
      bottom: 24,
    } as DOMRect);
  });
  vi.spyOn(pane.querySelector(".sftp-columns tr")!, "getBoundingClientRect").mockReturnValue({
    top: 0,
    bottom: 24,
  } as DOMRect);
  vi.spyOn(pane.querySelector(".sftp-pane__scroll")!, "getBoundingClientRect").mockReturnValue({
    left: 0,
    right: 1000,
  } as DOMRect);
}

function dragColumn(pane: HTMLElement, from: string, to: string, after = false) {
  columnPositions(pane);
  const label = pane.querySelector<HTMLElement>(`.sftp-columns__${from} button`)!;
  const start = label.closest("th")!.getBoundingClientRect();
  const target = pane.querySelector(`.sftp-columns__${to}`)!.getBoundingClientRect();
  fireEvent(label, resizePointer("pointerdown", start.left + start.width / 2));
  fireEvent(window, resizePointer("pointerup", target.left + (after ? 75 : 25)));
}

export {
  columnPositions,
  currentPath,
  dragColumn,
  editPath,
  fsMock,
  listingFor,
  localListing,
  openPath,
  remoteListing,
  resizePointer,
  session,
};
