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
