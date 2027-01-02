import "./support";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import { mainFilePageServices } from "@/features/sftp/runtime/mainFilePageServices";
import { createInternalDragEvent, createInternalTransfer } from "@/lib/session/drag/dragEvents";
import { fsMock, localListing, remoteListing } from "./support";

async function folderList() {
  const entries = Array.from({ length: 80 }, (_, index) => ({
    ...localListing.entries[1]!,
    name: "folder-" + index,
    path: "/srv/app/folder-" + index,
  }));
  fsMock.list.mockImplementation(async (source, path) => {
    if (source.kind === "local") return localListing;
    if (path && path !== remoteListing.path) return { path, entries: [] };
    return { ...remoteListing, entries };
  });
  render(<SftpPage sessionId="session-1" />);
  const source = (await screen.findByText("notes.txt")).closest<HTMLElement>(".sftp-row")!;
  const row = (await screen.findByText("folder-1")).closest<HTMLElement>(".sftp-row")!;
  const scroll = row.closest<HTMLElement>(".sftp-pane__scroll")!;
  // Of the 900px row, only [100, 400) is visible after horizontal scrolling.
  vi.spyOn(scroll, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 315, 180));
  Object.defineProperty(scroll, "clientWidth", { value: 300 });
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(-120, 26, 900, 26));
  return { source, row, scroll, pane: row.closest<HTMLElement>(".sftp-pane")! };
}

function start(source: Element) {
  const dataTransfer = createInternalTransfer();
  fireEvent.dragStart(source, { dataTransfer });
  return (element: Element, type: string, clientX: number) =>
    fireEvent(
      element,
      createInternalDragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer,
        clientX,
        clientY: 35,
      }),
    );
}

it.each([
  [300, "/srv/app"],
  [299, "/srv/app/folder-1"],
  [390, "/srv/app"],
] as const)("drops at x=%i in a full folder list into %s", async (x, path) => {
  const { source, row } = await folderList();
  const drag = start(source);
  const cell = row.querySelector(".sftp-row__name")!;
  drag(cell, "dragover", x);
  drag(cell, "drop", x);
  fireEvent.dragEnd(source);
  await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledOnce());
  expect(fsMock.transfer.mock.calls[0]![3]).toBe(path + "/notes.txt");
});

it("switches the highlighted zone and live destination without leaving the folder row", async () => {
  const { source, row, pane } = await folderList();
  const drag = start(source);
  const status = pane.querySelector('[role="status"]')!;
  drag(row, "dragover", 140);
  expect(status.textContent).toContain("Copy to /srv/app/folder-1");
  expect(row.querySelector("[data-drop-zone=folder].is-active")).toBeTruthy();
  drag(row, "dragover", 360);
  expect(status.textContent).toBe("Copy to /srv/app");
  expect(row.querySelector("[data-drop-zone=current].is-active")).toBeTruthy();
  fireEvent.dragLeave(row);
  expect(status.textContent).not.toContain("/srv/app");
  fireEvent.dragEnd(source);
  expect(fsMock.transfer).not.toHaveBeenCalled();
});

it("keeps the current-directory target visible across the full list height and accepts blank space", async () => {
  const { source, row, pane } = await folderList();
  const body = row.closest<HTMLElement>("[data-column-path]")!;
  const list = row.closest<HTMLElement>("[data-virtual-list]")!;
  const scroll = row.closest<HTMLElement>(".sftp-pane__scroll")!;
  const bodyRect = new DOMRect(100, 0, 300, 180);
  vi.spyOn(body, "getBoundingClientRect").mockReturnValue(bodyRect);
  vi.spyOn(scroll, "getBoundingClientRect").mockReturnValue(bodyRect);
  Object.defineProperty(scroll, "clientWidth", { value: 300 });
  const drag = start(source);
  const blank = list;
  drag(blank, "dragover", 350);
  expect(pane.querySelector('[role="status"]')?.textContent).toBe("Copy to /srv/app");
  const overlay = pane.querySelector<HTMLElement>(".sftp-drop-current")!;
  expect(overlay).toBeTruthy();
  expect(overlay.style.left).toBe("200px");
  expect(overlay.style.width).toBe("100px");
  drag(blank, "drop", 350);
  fireEvent.dragEnd(source);
  await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledOnce());
  expect(fsMock.transfer.mock.calls[0]![3]).toBe("/srv/app/notes.txt");
});

it.each([
  ["folder", 220],
  ["current", 355],
] as const)(
  "previews and copies an external drop in the %s zone without reading files on hover",
  async (zone, x) => {
    const native = vi.spyOn(mainFilePageServices, "onNativeDrop").mockResolvedValue(() => {});
    const { source, row, pane } = await folderList();
    const [drop, hover] = native.mock.calls[0]!;
    const paths = [localListing.entries[0]!.path];
    const path = zone === "folder" ? "/srv/app/folder-1" : "/srv/app";
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(),
    ] as unknown as DOMRectList);
    const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    const hit = vi.fn().mockReturnValue(row.querySelector(".sftp-row__icon svg"));
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hit });
    try {
      fsMock.list.mockClear();
      act(() => hover!({ x, y: 35, paths }));
      expect(pane.querySelector('[role="status"]')!.textContent).toBe("Copy to " + path);
      expect(row.querySelector(".is-active")?.getAttribute("data-drop-zone")).toBe(zone);
      act(() => hover!(null));
      expect(pane.querySelector("[data-drop-zone]")).toBeNull();
      hit.mockReturnValueOnce(source);
      act(() => hover!({ x, y: 35, paths }));
      expect(source.closest(".sftp-pane")?.querySelector('[role="status"]')?.textContent).toContain(
        "Cannot drop here",
      );
      act(() => hover!({ x, y: 35, paths }));
      expect(fsMock.list).not.toHaveBeenCalled();
      await act(async () => drop(paths, x, 35));
      expect(pane.querySelector("[data-drop-zone]")).toBeNull();
      expect(fsMock.transfer).toHaveBeenCalledOnce();
      expect(fsMock.transfer.mock.calls[0]!.slice(3, 5)).toEqual([path + "/notes.txt", false]);
      expect(fsMock.rename).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(document, "elementFromPoint", original);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  },
);

it("rejects the source folder and an unchanged directory, then moves to a sibling", async () => {
  const { row, pane } = await folderList();
  const source = pane.querySelector<HTMLElement>('[data-path="/srv/app/folder-0"]')!;
  const drag = start(source);
  const status = pane.querySelector('[role="status"]')!;
  expect(drag(source, "dragover", 100)).toBe(true);
  expect(status.textContent).toContain("Cannot drop here");
  expect(drag(row, "dragover", 390)).toBe(true);
  expect(status.textContent).toBe("Cannot drop here /srv/app");
  drag(row, "drop", 390);
  expect(fsMock.rename).not.toHaveBeenCalled();
  expect(drag(row, "dragover", 140)).toBe(false);
  expect(status.textContent).toBe("Move to /srv/app/folder-1");
  drag(row, "drop", 140);
  fireEvent.dragEnd(source);
  await waitFor(() =>
    expect(fsMock.rename).toHaveBeenCalledExactlyOnceWith(
      { kind: "remote", sessionId: "session-1" },
      "/srv/app/folder-0",
      "/srv/app/folder-1/folder-0",
      false,
    ),
  );
  expect(fsMock.transfer).not.toHaveBeenCalled();
});

it("refuses stale rows, recycled list gaps and stale columns on both sides", async () => {
  const { row, source, pane } = await folderList();
  const drag = start(source);
  const list = row.closest("[data-virtual-list]")!;
  const body = list.closest("[data-column-path]")!;
  drag(row, "dragover", 140);
  row.dataset.path = "/old";
  drag(row, "drop", 140);
  drag(row, "drop", 380);
  drag(list, "drop", 380);
  body.setAttribute("data-column-path", "/previous");
  drag(body, "drop", 140);
  fireEvent.dragEnd(source);
  expect(pane.querySelector("[data-drop-zone]")).toBeNull();
  expect(fsMock.transfer).not.toHaveBeenCalled();
  expect(fsMock.list).not.toHaveBeenCalledWith(expect.anything(), "/srv/app");
});

it("resolves a clipped ancestor's right third to that column even if its child is open", async () => {
  const { source, row, pane } = await folderList();
  fireEvent.click(screen.getAllByRole("button", { name: "View options" })[1]!);
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "Column view" }));
  fireEvent.click(pane.querySelector('[data-path="' + row.dataset.path + '"]')!);
  await waitFor(() => expect(pane.querySelectorAll("[data-column-path]")).toHaveLength(2));
  const ancestor = pane.querySelector<HTMLElement>('[data-column-path="/srv/app"]')!;
  const branch = ancestor.querySelector<HTMLElement>('[data-path="/srv/app/folder-1"]')!;
  const miller = ancestor.closest<HTMLElement>(".sftp-miller")!;
  vi.spyOn(miller, "getBoundingClientRect").mockReturnValue(new DOMRect(90, 0, 360, 200));
  Object.defineProperty(miller, "clientWidth", { value: 360 });
  vi.spyOn(branch, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 26, 240, 26));
  const drag = start(source);
  drag(branch, "dragover", 189);
  expect(pane.querySelector('[role="status"]')?.textContent).toBe("Copy to /srv/app/folder-1");
  drag(branch, "dragover", 190);
  expect(pane.querySelector('[role="status"]')?.textContent).toBe("Copy to /srv/app");
  expect(branch.querySelector("[data-drop-zone=current].is-active")).toBeTruthy();
  drag(branch, "drop", 190);
  fireEvent.dragEnd(source);
  await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledOnce());
  expect(fsMock.transfer.mock.calls[0]![3]).toBe("/srv/app/notes.txt");
});

it("rechecks the stationary pointer after a virtual row replaces a scrolling gap", async () => {
  const { source, row, scroll, pane } = await folderList();
  const list = row.closest("[data-virtual-list]")!;
  const next = pane.querySelector<HTMLElement>('[data-path="/srv/app/folder-2"]')!;
  const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  const hit = vi.fn().mockReturnValue(list);
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hit });
  try {
    const drag = start(source);
    drag(row, "dragover", 140);
    fireEvent.scroll(scroll);
    await waitFor(() => expect(hit).toHaveBeenCalledWith(140, 35));
    expect(pane.querySelector("[data-drop-zone]")).toBeNull();
    hit.mockReturnValue(next);
    // VirtualList commits the new window after the scroll event.
    list.append(document.createElement("div"));
    const status = pane.querySelector('[role="status"]')!;
    await waitFor(() => expect(status.textContent).toBe("Copy to /srv/app/folder-2"));
    // A recycled row is disconnected, so its dragleave cannot bubble to the list.
    drag(pane.querySelector(".sftp-columns th")!, "dragover", 140);
    expect(pane.querySelector("[data-drop-zone]")).toBeNull();
    expect(status.textContent).not.toContain("/srv/app");
    drag(next, "dragover", 140);
    drag(next, "drop", 140);
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledOnce());
    expect(fsMock.transfer.mock.calls[0]![3]).toBe("/srv/app/folder-2/notes.txt");
  } finally {
    fireEvent.dragEnd(source);
    if (original) Object.defineProperty(document, "elementFromPoint", original);
    else Reflect.deleteProperty(document, "elementFromPoint");
  }
});
