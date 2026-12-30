import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fsMock, remoteListing, session } from "./support";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import { mainFilePageServices } from "@/features/sftp/runtime/mainFilePageServices";
import { fileBrowserCatalogue } from "@/lib/files/browser/registry";
import { readDragPayload } from "@/lib/files/dnd";
import { useFileClipboard } from "@/store/files/fileClipboard";

const single = {
  ownerSessionId: session.id,
  source: { kind: "remote" as const, sessionId: session.id },
  path: remoteListing.path,
};

it("leaves unrelated entries untouched during rerenders, navigation and range copy", async () => {
  let reads = 0;
  const entries = Array.from({ length: 10_000 }, (_, index) => {
    const name = `file-${index}.txt`;
    const path = `${single.path}/${name}`;
    return {
      ...remoteListing.entries[0]!,
      name,
      get path() {
        // Neither the initial viewport nor the selection reaches the middle of the listing.
        if (index >= 2500 && index < 7500) reads++;
        return path;
      },
    };
  });
  fsMock.list.mockResolvedValue({ path: single.path, entries });
  const view = render(<SftpPage sessionId={session.id} single={single} />);
  await screen.findByText("file-0.txt");
  const body = screen.getByRole("listbox");
  fireEvent.keyDown(body, { key: "End" });
  expect(body.getAttribute("aria-activedescendant")).toMatch(/-row-9999$/);
  expect(reads).toBeGreaterThan(0);

  reads = 0;
  view.rerender(<SftpPage sessionId={session.id} single={single} />);
  const rerender = reads;
  reads = 0;
  fireEvent.keyDown(body, { key: "ArrowUp" });
  const arrow = reads;
  reads = 0;
  fireEvent.keyDown(body, { key: "ArrowUp", shiftKey: true });
  fireEvent.keyDown(body, { key: "c", ctrlKey: true });
  expect(useFileClipboard.getState().clip?.items.map((item) => item.name)).toEqual([
    "file-9997.txt",
    "file-9998.txt",
  ]);
  expect({ rerender, arrow, rangeCopy: reads }).toEqual({ rerender: 0, arrow: 0, rangeCopy: 0 });

  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(reads).toBeGreaterThan(0);
  expect(body.getAttribute("aria-activedescendant")).toMatch(/-row-2$/);
  reads = 0;
  fireEvent.keyDown(body, { key: "ArrowDown" });
  expect(within(body).getByRole("option", { selected: true }).dataset.path).toBe(
    `${single.path}/file-9996.txt`,
  );
  expect(reads).toBe(0);
});

function file(name: string) {
  return { ...remoteListing.entries[0]!, name, path: `${single.path}/${name}` };
}

it("orders provider selections for drag and previews the sole selection independently of the cursor", async () => {
  const a = file("a.txt");
  const b = file("b.txt");
  const folder = { ...file("folder"), isDir: true };
  fsMock.list.mockResolvedValue({ path: single.path, entries: [b, folder, a] });
  const preview = vi.spyOn(mainFilePageServices, "preview").mockImplementation(() => {});
  render(<SftpPage sessionId={session.id} single={single} />);
  await screen.findByText(a.name);
  const body = screen.getByRole("listbox");
  const button = screen.getByRole("button", { name: "Preview file" });
  const browser = fileBrowserCatalogue().items[0]!.browser;
  act(() => browser.select([b.path, a.path]));
  expect(button.hasAttribute("disabled")).toBe(true);
  const row = within(body).getByText(a.name).closest(".sftp-row")!;
  const dataTransfer = { setData: vi.fn(), getData: () => "" } as unknown as DataTransfer;
  fireEvent.dragStart(row, { dataTransfer });
  const payload = readDragPayload(dataTransfer);
  fireEvent.dragEnd(row);
  expect(payload?.items.map((item) => item.path)).toEqual([a.path, b.path]);

  fireEvent.click(row, { ctrlKey: true });
  expect(body.getAttribute("aria-activedescendant")).toBe(row.id);
  expect(row.getAttribute("aria-selected")).toBe("false");
  fireEvent.click(button);
  expect(preview).toHaveBeenLastCalledWith(b.path, single.source, {
    id: "files:a",
    paths: [a.path, b.path],
  });
});

it("updates preview and keyboard order after a same-size refresh and group folding", async () => {
  const a = file("a.txt");
  const b = file("b.md");
  const c = file("c.txt");
  fsMock.list.mockResolvedValueOnce({
    path: single.path,
    entries: [a, b, { ...c, isHidden: true }],
  });
  const preview = vi.spyOn(mainFilePageServices, "preview").mockImplementation(() => {});
  render(<SftpPage sessionId={session.id} single={single} />);
  fireEvent.click(await screen.findByText(a.name));
  const body = screen.getByRole("listbox");
  fireEvent.click(within(body).getByText(b.name), { ctrlKey: true });
  const button = screen.getByRole("button", { name: "Preview file" });
  expect(button.hasAttribute("disabled")).toBe(true);
  // Both selected paths still exist, but only b is visible after the refresh.
  fsMock.list.mockResolvedValueOnce({
    path: single.path,
    entries: [{ ...a, isHidden: true }, b, c],
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await within(body).findByText(c.name);
  expect(body.getAttribute("aria-activedescendant")).toMatch(/-row-0$/);
  fireEvent.click(button);
  expect(preview).toHaveBeenLastCalledWith(b.path, single.source, {
    id: "files:a",
    paths: [b.path, c.path],
  });

  fireEvent.click(screen.getByRole("button", { name: "View options" }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "Group by type" }));
  const group = within(body).getByRole("button", { name: /MD/ });
  fireEvent.click(group);
  expect(button.hasAttribute("disabled")).toBe(true);
  expect(body.hasAttribute("aria-activedescendant")).toBe(false);
  fireEvent.keyDown(body, { key: "Home" });
  expect(preview).toHaveBeenLastCalledWith(
    c.path,
    single.source,
    {
      id: "files:a",
      paths: [c.path],
    },
    true,
  );
  fireEvent.click(group);
  fireEvent.keyDown(body, { key: "ArrowUp" });
  expect(within(body).getByRole("option", { selected: true }).dataset.path).toBe(b.path);
});
