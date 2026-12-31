import "@/i18n/i18n";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ForwardingHostImportDialog } from "@/features/forwarding/components/ForwardingHostImportDialog";

afterEach(cleanup);
const hosts = ["Alpha", "Beta"].map((name) => ({
  id: name,
  name,
  host: `${name}.example`,
  username: "qa",
  port: 22,
}));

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
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(onImport).toHaveBeenCalledOnce();
});
