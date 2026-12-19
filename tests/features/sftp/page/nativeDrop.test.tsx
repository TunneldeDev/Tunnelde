import "./support";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import { mainFilePageServices } from "@/features/sftp/runtime/mainFilePageServices";
import { useDialogs } from "@/store/ui/dialogs";
import { useToasts } from "@/store/ui/toasts";
import { fsMock, listingFor, localListing } from "./support";

it("does not send files dropped on a tree folder to the current list", async () => {
  const nativeDrop = vi.spyOn(mainFilePageServices, "onNativeDrop").mockResolvedValue(() => {});
  render(<SftpPage sessionId="session-1" />);
  await screen.findByText("notes.txt");
  fireEvent.click(screen.getAllByRole("button", { name: "Directory tree" })[0]!);
  const folder = screen.getByRole("treeitem", { name: "src" });
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
    new DOMRect(),
  ] as unknown as DOMRectList);
  const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => folder });
  try {
    await act(async () => nativeDrop.mock.calls[0]![0](["/tmp/dropped.txt"], 10, 10));
    expect(fsMock.list).not.toHaveBeenCalledWith({ kind: "local" }, "/tmp");
    expect(fsMock.transfer).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(document, "elementFromPoint", original);
    else Reflect.deleteProperty(document, "elementFromPoint");
  }
});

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

it.each([false, true])(
  "checks the target before confirming an external overwrite, closed=%s",
  async (closed) => {
    const nativeDrop = vi.spyOn(mainFilePageServices, "onNativeDrop").mockResolvedValue(() => {});
    const item = { ...localListing.entries[0]!, path: "/tmp/tunnelde-drop/notes.txt" };
    fsMock.list.mockImplementation(async (source, path) =>
      source.kind === "local" && path === "/tmp/tunnelde-drop"
        ? { path, entries: [item] }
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
      await act(async () => nativeDrop.mock.calls[0]![0]([item.path], 10, 10));
      const confirm = vi.mocked(useDialogs.getState().confirm);
      await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
      expect(fsMock.transfer).not.toHaveBeenCalled();
      if (closed) view.unmount();
      act(() => confirm.mock.calls[0]![0].onConfirm());
      if (closed) {
        expect(fsMock.transfer).not.toHaveBeenCalled();
        expect(useToasts.getState().items.at(-1)?.message).toBe(
          "The panel state changed. Reopen it or try again.",
        );
      } else {
        await waitFor(() =>
          expect(fsMock.transfer).toHaveBeenCalledWith(
            { kind: "local" },
            item.path,
            { kind: "local" },
            "C:\\work\\notes.txt",
            false,
            true,
            expect.objectContaining({ id: expect.any(String), count: expect.any(Number) }),
          ),
        );
      }
      expect(fsMock.rename).not.toHaveBeenCalled();
    } finally {
      if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  },
);
