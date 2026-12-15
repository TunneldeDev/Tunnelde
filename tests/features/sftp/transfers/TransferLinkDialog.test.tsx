import "@/i18n/i18n";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TransferLinkDialog } from "@/features/sftp/transfers/TransferLinkDialog";
const mock = vi.hoisted(() => ({
  questions: vi.fn(),
  decide: vi.fn(),
  pause: vi.fn(),
  cancel: vi.fn(),
  listeners: new Map<string, () => void>(),
}));
vi.mock("@/lib/api/ipc", () => ({ isTauri: () => true, api: { transferCancel: mock.cancel } }));
vi.mock("@/lib/api/transfers", () => ({
  transferLinksApi: { questions: mock.questions, decide: mock.decide },
  transferApi: { pause: mock.pause },
}));
vi.mock("@/lib/events/native", () => ({
  nativeEvents: {
    on: (event: string, callback: () => void) => {
      mock.listeners.set(event, callback);
      return Promise.resolve(() => {});
    },
  },
}));
const question = {
  id: "question",
  taskId: "task",
  batchId: "batch",
  path: "/source/link",
  target: "../missing",
  resolved: null,
  error: null,
  unavailable: ["follow"],
};
beforeEach(() => {
  mock.questions.mockResolvedValue([question]);
  mock.decide.mockResolvedValue(undefined);
  mock.pause.mockResolvedValue(undefined);
  mock.cancel.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mock.listeners.clear();
});
it("disables unavailable choices and sends the exact question and batch choice", async () => {
  render(<TransferLinkDialog />);
  expect(await screen.findByRole("button", { name: "Copy target contents" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(screen.getByRole("switch"));
  fireEvent.click(screen.getByRole("button", { name: "Preserve link" }));
  await waitFor(() =>
    expect(mock.decide).toHaveBeenCalledExactlyOnceWith("task", "question", "preserve", true),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
it("keeps rejected decisions visible and allows an explicit skip", async () => {
  mock.decide.mockRejectedValueOnce(new Error("decision unavailable"));
  render(<TransferLinkDialog />);
  fireEvent.click(await screen.findByRole("button", { name: "Preserve link" }));
  expect((await screen.findByRole("alert")).textContent).toContain("decision unavailable");
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  await waitFor(() =>
    expect(mock.decide).toHaveBeenLastCalledWith("task", "question", "skip", false),
  );
});
it("pauses the task while retaining its pending decision", async () => {
  render(<TransferLinkDialog />);
  fireEvent.click(await screen.findByRole("button", { name: "Pause transfer" }));
  await waitFor(() => expect(mock.pause).toHaveBeenCalledWith("task"));
  expect(mock.decide).not.toHaveBeenCalled();
});
