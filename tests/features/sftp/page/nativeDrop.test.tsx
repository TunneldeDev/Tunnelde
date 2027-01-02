import "./support";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import { mainFilePageServices } from "@/features/sftp/runtime/mainFilePageServices";
import * as ipc from "@/lib/api/ipc";
import type { AppInfo } from "@/lib/api/types";
import { useSettings } from "@/store/preferences/settings";
import { useDialogs } from "@/store/ui/dialogs";
import { useToasts } from "@/store/ui/toasts";
import { fsMock, listingFor, localListing, remoteListing } from "./support";

const { listen, onDragDropEvent } = vi.hoisted(() => ({
  listen: vi.fn(),
  onDragDropEvent: vi.fn(),
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ label: "main", listen, onDragDropEvent }),
}));

it.each([
  { os: "macos", scale: 2, inset: 28, position: { x: 900, y: 378 } },
  { os: "macos", scale: 2, inset: 0, position: { x: 900, y: 350 } },
  { os: "macos", scale: 1, inset: 32, position: { x: 900, y: 382 } },
  { os: "windows", scale: 1.5, inset: 0, position: { x: 1350, y: 525 } },
])(
  "drops into the folder under the cursor on $os at scale $scale with a $inset point title bar",
  async ({ os, scale, inset, position }) => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    listen.mockResolvedValue(vi.fn());
    onDragDropEvent.mockResolvedValue(vi.fn());
    const previous = useSettings.getState().info;
    useSettings.setState({ info: { os } as AppInfo });
    vi.stubGlobal("devicePixelRatio", scale);
    vi.stubGlobal("innerHeight", 800);
    const file = { ...localListing.entries[0]!, name: "drop.txt", path: "/inbox/drop.txt" };
    const folder = { ...localListing.entries[1]!, name: "logs", path: "/srv/app/logs" };
    fsMock.list.mockImplementation(async (source, path) => {
      if (source.kind === "local" && path === "/inbox") return { path, entries: [file] };
      if (source.kind === "remote" && !path) return { ...remoteListing, entries: [folder] };
      return listingFor(source);
    });
    const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    try {
      render(<SftpPage sessionId="session-1" />);
      const remoteFolder = await screen.findByText("logs");
      const localFolder = screen.getByText("src");
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: (x: number, y: number) => (x === 900 && y === 350 ? remoteFolder : localFolder),
      });
      vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
        new DOMRect(0, 0, 1200, 800),
      ] as unknown as DOMRectList);
      const payload = { paths: [file.path], position };
      const status = remoteFolder.closest(".sftp-pane")!.querySelector('[role="status"]')!;
      const expectPreview = () => {
        expect(status.textContent).toBe("Copy to /srv/app/logs");
        expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "/inbox");
      };
      if (os === "macos") {
        expect(onDragDropEvent).not.toHaveBeenCalled();
        expect(listen).toHaveBeenCalledWith("ui://finder-drop", expect.any(Function));
        const hover = listen.mock.calls.find(([name]) => name === "ui://finder-hover")![1];
        const point = { ...payload, webviewHeight: 800 + inset };
        act(() => hover({ payload: point }));
        expectPreview();
        act(() => hover({ payload: null }));
        expect(status.textContent).not.toContain("/srv/app");
        act(() => hover({ payload: { ...point, paths: [] } }));
        expectPreview();
        await act(async () =>
          listen.mock.calls[0]![1]({ payload: { ...payload, webviewHeight: 800 + inset } }),
        );
      } else {
        const dispatch = onDragDropEvent.mock.calls[0]![0];
        act(() => dispatch({ payload: { type: "enter", ...payload } }));
        expectPreview();
        act(() => dispatch({ payload: { type: "leave" } }));
        expect(status.textContent).not.toContain("/srv/app");
        act(() => dispatch({ payload: { type: "over", position } }));
        expectPreview();
        await act(async () =>
          onDragDropEvent.mock.calls[0]![0]({ payload: { type: "drop", ...payload } }),
        );
      }
      expect(status.textContent).not.toContain("/srv/app");
      expect(fsMock.transfer).toHaveBeenCalledExactlyOnceWith(
        { kind: "local" },
        file.path,
        { kind: "remote", sessionId: "session-1" },
        "/srv/app/logs/drop.txt",
        false,
        false,
        expect.objectContaining({ count: 1 }),
      );
    } finally {
      useSettings.setState({ info: previous });
      vi.unstubAllGlobals();
      if (original) Object.defineProperty(document, "elementFromPoint", original);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  },
);

it.each(["tree folder", "column header", "breadcrumb", "stale column", "stale row"])(
  "does not send files dropped on a %s to the current list",
  async (target) => {
    const nativeDrop = vi.spyOn(mainFilePageServices, "onNativeDrop").mockResolvedValue(() => {});
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const pane = document.querySelector(".sftp-pane")!;
    let hit: Element;
    if (target === "tree folder") {
      fireEvent.click(screen.getAllByRole("button", { name: "Directory tree" })[0]!);
      hit = screen.getByRole("treeitem", { name: "src" });
    } else if (target === "column header") {
      hit = pane.querySelector(".sftp-columns th")!;
    } else if (target === "breadcrumb") {
      hit = pane.querySelector('[aria-current="location"]')!;
    } else if (target === "stale column") {
      hit = pane.querySelector("[data-column-path]")!;
      hit.setAttribute("data-column-path", "/previous");
    } else {
      hit = pane.querySelector("[data-path]")!;
      hit.setAttribute("data-path", "/previous/old");
    }
    expect(hit).toBeTruthy();
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(),
    ] as unknown as DOMRectList);
    const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => hit });
    try {
      await act(async () => nativeDrop.mock.calls[0]![0](["/tmp/dropped.txt"], 10, 10));
      expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "/tmp");
      expect(fsMock.transfer).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(document, "elementFromPoint", original);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  },
);

it.each(["local", "remote"] as const)(
  "copies external files and folders into the %s pane through transfers",
  async (target) => {
    const nativeDrop = vi.spyOn(mainFilePageServices, "onNativeDrop").mockResolvedValue(() => {});
    const items = [
      { ...localListing.entries[0]!, name: "file.txt", path: "/tmp/tunnelde-drop/file.txt" },
      { ...localListing.entries[1]!, name: "folder", path: "/tmp/tunnelde-drop/folder" },
    ];
    fsMock.list.mockImplementation(async (source, path) =>
      source.kind === "local" && path === "/tmp/tunnelde-drop"
        ? { path, entries: items }
        : listingFor(source),
    );
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("readme.md");
    const pane = view.container.querySelectorAll(".sftp-pane [role='listbox']")[
      target === "local" ? 0 : 1
    ]!;
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(),
    ] as unknown as DOMRectList);
    const originalHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => pane });
    try {
      await act(async () =>
        nativeDrop.mock.calls[0]![0](
          items.map((item) => item.path),
          10,
          10,
        ),
      );
      const destination = target === "local" ? "C:\\work\\" : "/srv/app/";
      const source =
        target === "local" ? { kind: "local" } : { kind: "remote", sessionId: "session-1" };
      await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledTimes(2));
      for (const item of items) {
        expect(fsMock.transfer).toHaveBeenCalledWith(
          { kind: "local" },
          item.path,
          source,
          `${destination}${item.name}`,
          false,
          false,
          expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
        );
      }
      expect(fsMock.rename).not.toHaveBeenCalled();
      expect(useDialogs.getState().confirm).not.toHaveBeenCalled();
    } finally {
      if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  },
);

it.each([
  { closed: false, overwrite: true },
  { closed: true, overwrite: true },
  { closed: false, overwrite: false },
  { closed: true, overwrite: false },
])(
  "checks the target before running an external drop decision (closed=$closed, overwrite=$overwrite)",
  async ({ closed, overwrite }) => {
    const nativeDrop = vi.spyOn(mainFilePageServices, "onNativeDrop").mockResolvedValue(() => {});
    const conflict = { ...localListing.entries[0]!, path: "/tmp/tunnelde-drop/notes.txt" };
    const fresh = { ...conflict, path: "/tmp/tunnelde-drop/fresh.txt", name: "fresh.txt" };
    fsMock.list.mockImplementation(async (source, path) =>
      source.kind === "local" && path === "/tmp/tunnelde-drop"
        ? { path, entries: [conflict, fresh] }
        : listingFor(source),
    );
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const pane = view.container.querySelector(".sftp-pane [role='listbox']")!;
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(),
    ] as unknown as DOMRectList);
    const originalHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => pane });
    try {
      await act(async () => nativeDrop.mock.calls[0]![0]([conflict.path, fresh.path], 10, 10));
      const confirm = vi.mocked(useDialogs.getState().confirm);
      await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
      expect(fsMock.transfer).not.toHaveBeenCalled();
      if (closed) view.unmount();
      const choice = confirm.mock.calls[0]![0];
      await act(async () => (overwrite ? choice.onConfirm() : choice.alternative!.onSelect()));
      if (closed) {
        expect(fsMock.transfer).not.toHaveBeenCalled();
        expect(useToasts.getState().items.at(-1)?.message).toBe(
          "The panel state changed. Reopen it or try again.",
        );
      } else {
        const batch = { id: expect.any(String), count: overwrite ? 2 : 1 };
        expect(fsMock.transfer).toHaveBeenCalledTimes(batch.count);
        expect(fsMock.transfer).toHaveBeenCalledWith(
          { kind: "local" },
          fresh.path,
          { kind: "local" },
          "C:\\work\\fresh.txt",
          false,
          false,
          batch,
        );
        if (overwrite) {
          expect(fsMock.transfer).toHaveBeenCalledWith(
            { kind: "local" },
            conflict.path,
            { kind: "local" },
            "C:\\work\\notes.txt",
            false,
            true,
            batch,
          );
        }
      }
      expect(fsMock.rename).not.toHaveBeenCalled();
    } finally {
      if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  },
);
