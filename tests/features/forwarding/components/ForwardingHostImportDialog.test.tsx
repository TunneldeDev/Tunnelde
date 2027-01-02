import "@/i18n/i18n";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ForwardingHostImportDialog } from "@/features/forwarding/components/ForwardingHostImportDialog";

afterEach(cleanup);
const hosts = [
  { id: "Alpha", name: "Alpha", host: "gateway.example", username: "alice", port: 2222 },
  { id: "Beta", name: "Beta", host: "storage.example", username: "operator", port: 22 },
];

function search(query: string) {
  fireEvent.change(screen.getByRole("combobox", { name: "Search hosts" }), {
    target: { value: query },
  });
}

it.each([
  ["alp", "Alpha"],
  ["GATEWAY", "Alpha"],
  ["oper", "Beta"],
  ["2222", "Alpha"],
  ["@name:ta", "Beta"],
  ["@host:gateway", "Alpha"],
  ["@user:operator", "Beta"],
  ["@port:=22", "Beta"],
  ["@name:al @host:gate @user:alice @port:222", "Alpha"],
])("filters hosts by %s", (query, expected) => {
  render(<ForwardingHostImportDialog hosts={hosts} onImport={vi.fn()} onClose={vi.fn()} />);
  search(query);
  expect(screen.getAllByRole("checkbox")).toEqual([
    screen.getByRole("checkbox", { name: new RegExp(expected) }),
  ]);
});

it("offers only the four SSH host filter fields", () => {
  render(<ForwardingHostImportDialog hosts={hosts} onImport={vi.fn()} onClose={vi.fn()} />);
  fireEvent.focus(screen.getByRole("combobox", { name: "Search hosts" }));
  search("@");
  const options = within(screen.getByRole("listbox"));
  expect(options.getAllByRole("option")).toHaveLength(4);
  for (const token of ["@host:", "@name:", "@user:", "@port:"])
    expect(options.getByText(token)).toBeTruthy();
});

it("selects and deselects only shown hosts, and submits checked hosts hidden by search", async () => {
  const onImport = vi.fn().mockResolvedValue(undefined);
  render(<ForwardingHostImportDialog hosts={hosts} onImport={onImport} onClose={vi.fn()} />);

  search("@name:alpha");
  fireEvent.click(screen.getByRole("button", { name: "Select all shown" }));
  expect(screen.getByRole("button", { name: "Import selected (1)" })).toBeTruthy();
  search("@name:beta");
  expect((screen.getByRole("checkbox", { name: /Beta/ }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Select all shown" }));
  expect(screen.getByRole("button", { name: "Import selected (2)" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Deselect all shown" }));
  expect((screen.getByRole("checkbox", { name: /Beta/ }) as HTMLInputElement).checked).toBe(false);

  search("no such host");
  expect(screen.getByRole("status").textContent).toBe("No matches");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(
    (screen.getByRole("button", { name: "Select all shown" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Import selected (1)" }));
  await waitFor(() => expect(onImport).toHaveBeenCalledExactlyOnceWith(["Alpha"]));
});

it("preserves the empty-list guidance when there are no importable hosts", () => {
  render(<ForwardingHostImportDialog hosts={[]} onImport={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByRole("status").textContent).toBe(
    "Create an SSH host in Hosts first, then import it here.",
  );
  expect(screen.queryByRole("combobox")).toBeNull();
  expect((screen.getByRole("button", { name: "Select all" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

it("selects multiple SSH hosts and imports them together after confirmation", async () => {
  const onImport = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(<ForwardingHostImportDialog hosts={hosts} onImport={onImport} onClose={onClose} />);
  expect(
    (screen.getByRole("button", { name: "Import selected (0)" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Alpha/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Beta/ }));
  expect(onImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Import selected (2)" }));
  await waitFor(() => expect(onImport).toHaveBeenCalledExactlyOnceWith(["Alpha", "Beta"]));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

it("retains selection and displays an import failure for retry", async () => {
  const onImport = vi
    .fn()
    .mockRejectedValueOnce(new Error("SSH host unavailable"))
    .mockResolvedValueOnce(undefined);
  const onClose = vi.fn();
  render(<ForwardingHostImportDialog hosts={hosts} onImport={onImport} onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all" }));
  fireEvent.click(screen.getByRole("button", { name: "Import selected (2)" }));
  expect((await screen.findByRole("alert")).textContent).toContain("SSH host unavailable");
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Import selected (2)" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

it("keeps the filter and retries only the hosts still eligible after a partial import", async () => {
  const onImport = vi
    .fn()
    .mockRejectedValueOnce(new Error("SSH host unavailable"))
    .mockResolvedValueOnce(undefined);
  const onClose = vi.fn();
  const dialog = render(
    <ForwardingHostImportDialog hosts={hosts} onImport={onImport} onClose={onClose} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Select all" }));
  search("@name:alpha");
  fireEvent.click(screen.getByRole("button", { name: "Import selected (2)" }));
  expect((await screen.findByRole("alert")).textContent).toContain("SSH host unavailable");
  expect(onClose).not.toHaveBeenCalled();

  dialog.rerender(
    <ForwardingHostImportDialog hosts={hosts.slice(1)} onImport={onImport} onClose={onClose} />,
  );
  expect(screen.getByRole("status").textContent).toBe("No matches");
  fireEvent.click(screen.getByRole("button", { name: "Clear host search" }));
  expect((screen.getByRole("checkbox", { name: /Beta/ }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Import selected (1)" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onImport.mock.calls).toEqual([[["Alpha", "Beta"]], [["Beta"]]]);
});

it("prevents duplicate submissions while a batch is pending", async () => {
  let finish!: () => void;
  const onImport = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const onClose = vi.fn();
  render(<ForwardingHostImportDialog hosts={hosts} onImport={onImport} onClose={onClose} />);
  fireEvent.click(screen.getByRole("button", { name: "Select all" }));
  fireEvent.click(screen.getByRole("button", { name: "Import selected (2)" }));
  expect((screen.getByRole("button", { name: /Importing/ }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  const input = screen.getByRole("combobox", { name: "Search hosts" }) as HTMLInputElement;
  expect(input.matches(":disabled")).toBe(true);
  search("Beta");
  expect(input.value).toBe("");
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(onImport).toHaveBeenCalledOnce();
});
