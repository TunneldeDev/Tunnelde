import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { FileHistoryButton } from "@/features/sftp/page/FileHistoryButton";
import type { FileHistoryEntry } from "@/lib/files/history";
const source = { kind: "local" } as const;
const entry = (id: string, pending = false): FileHistoryEntry => ({
  id,
  pending,
  undoing: false,
  kind: "delete",
  original: `/original-${id}`,
  current: `/retained-${id}`,
  createdAt: 1,
  steps: [{ from: `/original-${id}`, to: `/retained-${id}` }],
});
function fixture(rows = [entry("latest"), entry("older")]) {
  return {
    history: vi.fn().mockResolvedValue(rows),
    undo: vi.fn().mockResolvedValue(undefined),
    forget: vi.fn().mockResolvedValue(undefined),
  };
}
const open = () => fireEvent.click(screen.getByRole("button", { name: "File operation history" }));
describe("file history", () => {
  it("loads source history and restores only the newest entry before refreshing", async () => {
    const fs = fixture();
    const refresh = vi.fn().mockResolvedValue(undefined);
    render(<FileHistoryButton fs={fs} source={source} refresh={refresh} disabled={false} />);
    open();
    await screen.findByText("/original-latest");
    expect(fs.history).toHaveBeenCalledWith(source);
    fs.history.mockResolvedValue([entry("older")]);
    fireEvent.click(screen.getByRole("button", { name: "Undo last file operation" }));
    await waitFor(() => expect(fs.undo).toHaveBeenCalledWith(source, "latest"));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByText("/original-latest")).toBeNull());
    expect(fs.forget).not.toHaveBeenCalled();
  });
  it("never retries uncertain work and requires explicit confirmation before forgetting", async () => {
    const fs = fixture([entry("uncertain", true)]);
    const refresh = vi.fn().mockResolvedValue(undefined);
    render(<FileHistoryButton fs={fs} source={source} refresh={refresh} disabled={false} />);
    open();
    await screen.findByText("/original-uncertain");
    expect(
      (screen.getByRole("button", { name: "Undo last file operation" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Forget latest entry" }));
    expect(fs.forget).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("No files will be deleted or restored");
    fs.history.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(fs.forget).toHaveBeenCalledWith(source, "uncertain"));
    expect(fs.undo).not.toHaveBeenCalled();
  });
  it("refreshes after a failed undo and keeps its conflict visible", async () => {
    const fs = fixture();
    const refresh = vi.fn().mockResolvedValue(undefined);
    fs.undo.mockRejectedValue(new Error("collision"));
    render(<FileHistoryButton fs={fs} source={source} refresh={refresh} disabled={false} />);
    open();
    await screen.findByText("/original-latest");
    fireEvent.click(screen.getByRole("button", { name: "Undo last file operation" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    await waitFor(() => expect(fs.history).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("/original-latest")).toBeTruthy();
  });
  it("ignores a pending response after the source view has been replaced", async () => {
    let resolve!: (rows: FileHistoryEntry[]) => void;
    const fs = fixture();
    fs.history.mockReturnValueOnce(
      new Promise<FileHistoryEntry[]>((r) => {
        resolve = r;
      }),
    );
    const refresh = vi.fn().mockResolvedValue(undefined);
    const view = render(
      <FileHistoryButton key="first" fs={fs} source={source} refresh={refresh} disabled={false} />,
    );
    open();
    const remote = { kind: "remote", sessionId: "new-session" } as const;
    fs.history.mockResolvedValue([entry("remote")]);
    view.rerender(
      <FileHistoryButton key="second" fs={fs} source={remote} refresh={refresh} disabled={false} />,
    );
    open();
    await screen.findByText("/original-remote");
    await act(async () => resolve([entry("stale")]));
    expect(screen.queryByText("/original-stale")).toBeNull();
    expect(screen.getByText("/original-remote")).toBeTruthy();
  });
});
