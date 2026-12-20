import "./support";
import { fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import { it, expect } from "vitest";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import { fsMock } from "./support";
import { useContextMenu } from "@/store/ui/contextMenu";
import { useDialogs } from "@/store/ui/dialogs";

it("routes undo/redo from file focus and offers both in the context menu", async () => {
  render(<SftpPage sessionId="session-1" />);
  const file = await screen.findByText("notes.txt");
  fsMock.history.mockResolvedValue([{ id: "delete-1", canUndo: true, pending: false }]);
  const body = file.closest(".sftp-pane")!.querySelector<HTMLElement>(".sftp-pane__body")!;
  body.focus();
  fireEvent.keyDown(body, { key: "z", code: "KeyZ", ctrlKey: true });
  await waitFor(() =>
    expect(fsMock.undo).toHaveBeenCalledWith({ kind: "local" }, "delete-1", false),
  );
  fsMock.history.mockResolvedValue([
    { id: "delete-1", canRedo: true, canUndo: false, pending: false },
  ]);
  fireEvent.keyDown(body, { key: "z", code: "KeyZ", ctrlKey: true, shiftKey: true });
  await waitFor(() =>
    expect(fsMock.undo).toHaveBeenCalledWith({ kind: "local" }, "delete-1", true),
  );
  fireEvent.contextMenu(file);
  expect(useContextMenu.getState().menu?.items.map((item) => item.label)).toEqual(
    expect.arrayContaining(["Undo", "Redo", "Permanently delete"]),
  );
});

it("adds Shift to the ordinary delete chord to permanently delete after explicit confirmation", async () => {
  render(<SftpPage sessionId="session-1" />);
  const file = await screen.findByText("notes.txt");
  fireEvent.click(file);
  const body = file.closest(".sftp-pane")!.querySelector<HTMLElement>(".sftp-pane__body")!;
  body.focus();
  fireEvent.keyDown(body, { key: "Delete", code: "Delete", shiftKey: true });
  const confirm = useDialogs.getState().confirm;
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  const request = (
    confirm as unknown as {
      mock: { calls: Array<[{ title: string; onConfirm: () => Promise<void> }]> };
    }
  ).mock.calls.at(-1)![0];
  expect(request.title).toBe("Permanently delete");
  expect(fsMock.remove).not.toHaveBeenCalled();
  await act(() => request.onConfirm());
  expect(fsMock.remove).toHaveBeenCalledWith({ kind: "local" }, "C:\\work\\notes.txt", false, true);
});
