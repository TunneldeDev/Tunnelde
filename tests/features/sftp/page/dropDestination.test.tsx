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
  Object.defineProperties(scroll, {
    clientWidth: { value: 300 },
    clientHeight: { value: 165 },
  });
  vi.spyOn(scroll.parentElement!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(100, 0, 315, 180),
  );
  vi.spyOn(scroll.querySelector(".sftp-columns")!, "getBoundingClientRect").mockReturnValue(
    new DOMRect(-120, 0, 900, 25),
  );
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(-120, 26, 900, 26));
  return { source, row, scroll, pane: row.closest<HTMLElement>(".sftp-pane")! };
}

function start(source: Element) {
  const dataTransfer = createInternalTransfer();
  fireEvent.dragStart(source, { dataTransfer });
  return (element: Element, type: string, clientX: number, clientY = 35) =>
    fireEvent(
      element,
      createInternalDragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer,
        clientX,
        clientY,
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
  expect(pane.querySelector("[data-drop-zone=folder].is-active")).toBeTruthy();
  const current = pane.querySelector<HTMLElement>(".sftp-drop-current")!;
  expect(current.textContent).toBe("Current folder");
  expect(current.dataset.effect).toBe("copy");
  expect(current.classList.contains("is-active")).toBe(false);
  drag(row, "dragover", 360);
  expect(status.textContent).toBe("Copy to /srv/app");
  expect(pane.querySelector("[data-drop-zone=current].is-active")).toBeTruthy();
  fireEvent.dragLeave(row);
  expect(status.textContent).not.toContain("/srv/app");
  fireEvent.dragEnd(source);
  expect(fsMock.transfer).not.toHaveBeenCalled();
});

it.each([140, 350])("copies from either side of real blank space at x=%i", async (x) => {
  const { source, row, pane, scroll } = await folderList();
  const blank = row.closest<HTMLElement>("[data-column-path]")!;
  const drag = start(source);
  expect(drag(blank, "dragover", x)).toBe(false);
  const overlay = pane.querySelector<HTMLElement>(".sftp-drop-current")!;
  expect(overlay).toBeTruthy();
  expect(scroll.contains(overlay)).toBe(false);
  expect(pane.querySelector<HTMLElement>(".sftp-drop-zones")!.style).toMatchObject({
    left: "0px",
    top: "25px",
    width: "300px",
    height: "140px",
  });
  drag(blank, "drop", x);
  fireEvent.dragEnd(source);
  await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledOnce());
  expect(fsMock.transfer.mock.calls[0]![3]).toBe("/srv/app/notes.txt");
});

it.each([140, 350])("allows a file row at x=%i in a measured viewport", async (x) => {
  render(<SftpPage sessionId="session-1" />);
  const source = (await screen.findByText("notes.txt")).closest(".sftp-row")!;
  const file = await screen.findByText("readme.md");
  const body = file.closest("[data-column-path]")!;
  const scroll = file.closest(".sftp-pane__scroll")!;
  for (const node of [body, scroll]) {
    vi.spyOn(node, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 300, 180));
    Object.defineProperties(node, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
  }
  const drag = start(source);
  expect(drag(file, "dragover", x)).toBe(false);
  drag(file, "drop", x);
  fireEvent.dragEnd(source);
  await waitFor(() => expect(fsMock.transfer).toHaveBeenCalledOnce());
  expect(fsMock.transfer.mock.calls[0]![3]).toBe("/srv/app/notes.txt");
});

it("excludes the sticky heading, scrollbars and positions outside the viewport", async () => {
  const { source, row, pane } = await folderList();
  const blank = row.closest("[data-column-path]")!;
  const drag = start(source);
  fsMock.list.mockClear();
  for (const [x, y] of [
    [99, 35],
    [400, 35],
    [415, 35],
    [380, 24],
    [380, 165],
  ] as const) {
    expect(drag(blank, "dragover", x, y)).toBe(true);
    expect(pane.querySelector("[data-drop-zone]")).toBeNull();
    drag(blank, "drop", x, y);
  }
  fireEvent.dragEnd(source);
  expect(fsMock.list).not.toHaveBeenCalled();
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
      expect(pane.querySelector("[data-drop-zone].is-active")?.getAttribute("data-drop-zone")).toBe(
        zone,
      );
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
  expect(pane.querySelector('[data-drop-zone="folder"]')?.getAttribute("data-effect")).toBe("move");
  const current = pane.querySelector('.sftp-drop-current[data-effect="none"]');
  expect(current?.textContent).toContain("Cannot drop here");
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
  fsMock.list.mockClear();
  // The row can remain mounted just outside the virtual window.
  for (const x of [140, 380]) {
    expect(drag(row, "dragover", x, 80)).toBe(true);
    drag(row, "drop", x, 80);
  }
  row.dataset.path = "/old";
  for (const invalid of [row, list, row.parentElement!]) {
    for (const x of [140, 380]) {
      expect(drag(invalid, "dragover", x)).toBe(true);
      expect(pane.querySelector("[data-drop-zone]")).toBeNull();
      drag(invalid, "drop", x);
    }
  }
  body.setAttribute("data-column-path", "/previous");
  drag(body, "drop", 140);
  drag(body, "drop", 380);
  fireEvent.dragEnd(source);
  expect(pane.querySelector("[data-drop-zone]")).toBeNull();
  expect(fsMock.transfer).not.toHaveBeenCalled();
  expect(fsMock.list).not.toHaveBeenCalled();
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
  Object.defineProperty(miller, "clientHeight", { value: 190 });
  vi.spyOn(ancestor, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 25, 255, 165));
  Object.defineProperties(ancestor, { clientWidth: { value: 240 }, clientHeight: { value: 165 } });
  vi.spyOn(branch, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 26, 240, 26));
  const drag = start(source);
  expect(drag(ancestor, "dragover", 245)).toBe(true);
  expect(drag(ancestor, "dragover", 89)).toBe(true);
  drag(branch, "dragover", 189);
  expect(pane.querySelector('[role="status"]')?.textContent).toBe("Copy to /srv/app/folder-1");
  drag(branch, "dragover", 190);
  expect(pane.querySelector('[role="status"]')?.textContent).toBe("Copy to /srv/app");
  expect(pane.querySelector("[data-drop-zone=current].is-active")).toBeTruthy();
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
