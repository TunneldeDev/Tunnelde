import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import i18n from "@/i18n/i18n";

import { FloatingPanelLayer, SidebarContents } from "@/components/layout/sidebar/SidebarDock";

import { useNavigation } from "@/store/workspace/navigation";

function FileTransfers() {
  return (
    <>
      <SidebarContents />
      <FloatingPanelLayer />
    </>
  );
}

import { transferApi } from "@/lib/api/transfers";

import { useTransfers } from "@/store/files/transfers";

import { useTransferPanel } from "@/store/files/transferPanel";

import { viewIsBusy } from "@/lib/session/workspace/viewState";

import { useWorkspace } from "@/store/workspace";

import { useSsh } from "@/store/session/ssh";

import { TransferLocation } from "@/features/sftp/transfers/TransferLocation";

import { registerBackgroundTaskSources } from "@/app/backgroundTaskSources";
import { BackgroundTaskStatusButton } from "@/features/tasks/BackgroundTasks";

let stopSources: () => void;

afterEach(() => {
  cleanup();
  stopSources?.();
});

beforeEach(async () => {
  useWorkspace.setState({ tabs: [] });
  useNavigation.setState({ sidebarVisible: false, visitedSidebars: ["tasks"] });
  stopSources = registerBackgroundTaskSources();
  await i18n.changeLanguage("en-US");
  useTransferPanel.setState({ open: true, pinned: false, bounds: null });
  useSsh.setState({ sessions: [] });
  useTransfers.setState({
    items: [
      {
        id: "job",
        name: "file",
        direction: "transfer",
        status: "running",
        transferred: 0,
        total: 1000,
        updatedAt: Date.now(),
        durable: true,
        error: null,
      },
    ],
  });
});

it("does not inspect a disconnected, changed or unidentified remote as a local path", () => {
  const open = vi.spyOn(useWorkspace.getState(), "openFilePane").mockReturnValue("files:review");
  const item = {
    ...useTransfers.getState().items[0]!,
    fromHostId: "host",
    fromSession: "old",
    fromAddress: "user@original:22",
  };
  render(
    <TransferLocation item={item} side="from" path="/work/source.txt" label="Source" inspect />,
  );
  const button = screen.getByRole("button", { name: "Open source location" });
  expect(button).toHaveProperty("disabled", true);
  fireEvent.click(button);
  expect(open).not.toHaveBeenCalled();
});

it("inspects only a live connection matching the recorded host and address", () => {
  const open = vi.spyOn(useWorkspace.getState(), "openFilePane").mockReturnValue("files:review");
  const session = {
    id: "new",
    hostId: "host",
    address: "user@original:22",
    title: "Original",
    cols: 80,
    rows: 24,
    connectedAt: 1,
  };
  useSsh.setState({
    sessions: [
      { ...session, id: "changed", address: "user@different:22" },
      { ...session, id: "forward", purpose: "forwarding" },
      session,
    ],
  });
  const item = {
    ...useTransfers.getState().items[0]!,
    fromHostId: "host",
    fromSession: "old",
    fromAddress: "user@original:22",
  };
  render(
    <TransferLocation item={item} side="from" path="/work/source.txt" label="Source" inspect />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open source location" }));
  expect(open).toHaveBeenCalledWith(
    {
      source: { kind: "remote", sessionId: "new" },
      path: "/work",
      ownerSessionId: "new",
      remoteIdentity: { hostId: "host", address: "user@original:22" },
    },
    "Original",
  );
  act(() => useSsh.setState({ sessions: [{ ...session, address: "user@changed:22" }] }));
  expect(screen.getByRole("button", { name: "Open source location" })).toHaveProperty(
    "disabled",
    true,
  );
});

it("confirms offline removal separately from cleanup and restores the task with its recovery data", async () => {
  const change = vi.spyOn(transferApi, "setCleanupDismissed").mockResolvedValue(undefined);
  const clear = vi.spyOn(transferApi, "clear").mockResolvedValue(null);
  const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
  const item = {
    ...useTransfers.getState().items[0]!,
    name: "chenxiang_lasthwk",
    status: "cleanupPending" as const,
    error: "sftp.transferTimedOut",
    toHostId: "offline",
    toAddress: "qa@example:22",
    skippedLinks: ["/skip/a", "/skip/b"],
    backupRecovery: { backup: "/dest/.backup", destination: "/dest/file" },
  };
  useTransfers.setState({ items: [item] });
  const { container } = render(
    <>
      <BackgroundTaskStatusButton />
      <FileTransfers />
    </>,
  );
  const badge = () => container.querySelector(".background-status__badge");
  const remove = () => screen.getByRole("button", { name: "Force remove task" });
  expect(badge()?.textContent).toBe("1");
  expect(screen.getByRole("button", { name: "Retry cleanup" })).toBeTruthy();
  const links = screen.getByText(/Skipped symbolic links/);
  expect(links.getAttribute("title")).toBe("/skip/a\n/skip/b");
  expect(links.closest(".transfer-task__summary")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Clear finished tasks" })).toHaveProperty(
    "disabled",
    true,
  );
  remove().focus();
  fireEvent.click(remove());
  const dialog = await screen.findByRole("dialog", { name: "Force remove task" });
  expect(dialog.textContent).toContain(item.name);
  expect(dialog.textContent).toContain("Temporary files may remain");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  const cancel = screen.getByRole("button", { name: "Cancel" });
  fireEvent.click(cancel);
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Force remove task" })).toBeNull(),
  );
  await waitFor(() => expect(document.activeElement).toBe(remove()));
  expect(change).not.toHaveBeenCalled();
  expect(badge()?.textContent).toBe("1");
  fireEvent.click(remove());
  fireEvent.click(await screen.findByRole("button", { name: "Force remove" }));
  const removed = await screen.findByRole("button", { name: /Removed tasks/ });
  expect(change).toHaveBeenCalledExactlyOnceWith(item.id, true);
  expect(removed.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(removed);
  expect(screen.queryByRole("article")).toBeNull();
  expect(screen.queryByRole("button", { name: /Needs attention/ })).toBeNull();
  expect(badge()).toBeNull();
  fireEvent.click(removed);
  expect(screen.getByText("qa@example:22:/dest/.backup")).toBeTruthy();
  const restore = screen.getByRole("button", { name: "Restore task reminders" });
  restore.focus();
  fireEvent.click(restore);
  const attention = await screen.findByRole("button", { name: /Needs attention/ });
  expect(document.activeElement).toBe(attention);
  expect(change).toHaveBeenLastCalledWith(item.id, false);
  expect(screen.getByRole("article", { name: item.name })).toBeTruthy();
  expect(badge()?.textContent).toBe("1");
  fireEvent.click(remove());
  fireEvent.click(await screen.findByRole("button", { name: "Force remove" }));
  const removedAgain = await screen.findByRole("button", { name: /Removed tasks/ });
  expect(removedAgain.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("article")).toBeNull();
  expect(clear).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
});

it("keeps failed dismissal visible and permits retrying from the confirmation", async () => {
  const change = vi
    .spyOn(transferApi, "setCleanupDismissed")
    .mockRejectedValueOnce(new Error("write failed"))
    .mockResolvedValue(undefined);
  useTransfers.setState({
    items: [{ ...useTransfers.getState().items[0]!, status: "cleanupPending" }],
  });
  render(<FileTransfers />);
  fireEvent.click(screen.getByRole("button", { name: "Force remove task" }));
  const confirm = await screen.findByRole("button", { name: "Force remove" });
  fireEvent.click(confirm);
  await waitFor(() => {
    expect(change).toHaveBeenCalledOnce();
    expect(confirm).toHaveProperty("disabled", false);
  });
  expect(screen.getByRole("article", { name: "file" })).toBeTruthy();
  expect(useTransfers.getState().items[0]?.cleanupDismissed).toBeFalsy();
  fireEvent.click(confirm);
  await screen.findByRole("button", { name: /Removed tasks/ });
  expect(change).toHaveBeenCalledTimes(2);
});

it("shows a backup recovery error without expanding task details", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "cleanupPending",
      error: "sftp.backupRecoveryRequired",
    })),
  }));
  const { container } = render(<FileTransfers />);
  expect(screen.getByText(/backup is a hidden .tunnelde file/)).toBeTruthy();
  expect(container.querySelector(".transfer-task__details")).toBeNull();
});

it("explains a local cleanup conflict without promising recovery by reconnecting", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "cleanupPending",
      error: "sftp.typeConflict",
      toHostId: null,
    })),
  }));
  render(<FileTransfers />);
  expect(
    screen.getByText(/Cleanup is incomplete. Retry cleanup or force remove the task/),
  ).toBeTruthy();
  expect(screen.getByText(/A file and folder cannot replace one another/)).toBeTruthy();
  expect(screen.queryByText(/will be cleaned when the destination reconnects/)).toBeNull();
  expect(screen.getByRole("button", { name: "Retry cleanup" })).toBeTruthy();
});

it("shows the specific backup and original destination for manual recovery", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "cleanupPending",
      error: "sftp.backupRecoveryRequired",
      backupRecovery: {
        backup: "/remote/nested/.tunnelde-job.backup",
        destination: "/remote/nested/a.txt",
      },
    })),
  }));
  render(<FileTransfers />);
  expect(screen.getByText("Backup")).toBeTruthy();
  expect(screen.getByText("/remote/nested/.tunnelde-job.backup")).toBeTruthy();
  expect(screen.getByText("Original destination")).toBeTruthy();
  expect(screen.getByText("/remote/nested/a.txt")).toBeTruthy();
  expect(
    screen.queryByText(/Temporary data will be cleaned when the destination reconnects/),
  ).toBeNull();
});

it("warns when the file at a recorded backup path cannot be identified", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "cleanupPending",
      error: "sftp.backupUnrecognized",
      backupRecovery: { backup: "/remote/.backup", destination: "/remote/file" },
    })),
  }));
  render(<FileTransfers />);
  expect(screen.getByText(/cannot be verified as the previous destination/)).toBeTruthy();
  expect(screen.getByText("/remote/.backup")).toBeTruthy();
  expect(screen.getByText("/remote/file")).toBeTruthy();
});

it("keeps the last known recovery paths visible after a reconnect failure", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "cleanupPending",
      error: "sftp.reconnectRequired",
      toAddress: "user@example:22",
      backupRecovery: { backup: "/dir/.backup", destination: "/dir/file" },
    })),
  }));
  render(<FileTransfers />);
  expect(screen.getByText(/Last detected recovery location/)).toBeTruthy();
  expect(screen.getByText("user@example:22:/dir/.backup")).toBeTruthy();
  expect(screen.getByText("user@example:22:/dir/file")).toBeTruthy();
});

it("bulk clears finished and failed transfers and keeps deferred remote cleanup visible", async () => {
  const template = useTransfers.getState().items[0]!;
  const pending = {
    ...template,
    id: "failed",
    status: "cleanupPending" as const,
    updatedAt: Date.now(),
    fromHostId: null,
    toHostId: "offline",
    error: "sftp.reconnectRequired",
  };
  const clear = vi
    .spyOn(transferApi, "clear")
    .mockImplementation(async (id) => (id === "failed" ? pending : null));
  useTransfers.setState({
    items: [
      template,
      { ...template, id: "paused", status: "paused" },
      { ...template, id: "done", status: "done" },
      { ...template, id: "cancelled", status: "cancelled" },
      { ...template, id: "failed", status: "failed" },
    ],
  });
  render(<FileTransfers />);
  fireEvent.click(screen.getByRole("button", { name: "Clear finished tasks" }));
  await waitFor(() => expect(clear).toHaveBeenCalledTimes(3));
  await waitFor(() =>
    expect(useTransfers.getState().items.map((item) => item.id)).toEqual([
      "job",
      "paused",
      "failed",
    ]),
  );
  expect(useTransfers.getState().items[2]?.status).toBe("cleanupPending");
  expect(
    screen.getByRole("button", { name: "Clear finished tasks" }).hasAttribute("disabled"),
  ).toBe(true);
});

it("starts collapsed and does not mount every task detail when there are many transfers", () => {
  const template = useTransfers.getState().items[0]!;
  useTransfers.setState({
    items: Array.from({ length: 70 }, (_, n) => ({ ...template, id: String(n), name: `job-${n}` })),
  });
  const { container } = render(<FileTransfers />);
  expect(screen.getAllByRole("article")).toHaveLength(20);
  expect(container.querySelectorAll(".transfer-task__details")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Show 50 more" }));
  expect(screen.getAllByRole("article")).toHaveLength(40);
  fireEvent.click(screen.getByRole("button", { name: /In progress/ }));
  expect(screen.queryAllByRole("article")).toHaveLength(0);
});

it("closes on Escape and restores focus to the invoking control", () => {
  const trigger = document.createElement("button");
  document.body.append(trigger);
  trigger.focus();
  render(<FileTransfers />);
  fireEvent.keyDown(screen.getByRole("dialog", { name: "Background tasks" }), {
    key: "Escape",
  });
  expect(useTransferPanel.getState().open).toBe(false);
  expect(document.activeElement).toBe(trigger);
  trigger.remove();
});

it("keeps controls and order stable while other tasks report progress", () => {
  const template = useTransfers.getState().items[0]!;
  useTransfers.setState({ items: [template, { ...template, id: "second", name: "second" }] });
  render(<FileTransfers />);
  const button = screen.getAllByRole("button", { name: "Pause transfer" })[0]!;
  button.focus();
  act(() => useTransfers.getState().apply({ ...template, transferred: 600 }));
  expect(screen.getAllByRole("article")[0]?.getAttribute("aria-label")).toBe("file");
  expect(document.activeElement).toBe(button);
});

it("shows queued work without a false speed and lets the user cancel or pause it", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({ ...item, phase: "queued" })),
  }));
  render(<FileTransfers />);
  expect(screen.getByText("Queued")).toBeTruthy();
  expect(screen.queryByText("Calculating speed…")).toBeNull();
  expect(screen.getByRole("button", { name: "Pause transfer" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Cancel transfer" })).toBeTruthy();
});

function mockPanelRect() {
  const panel = screen.getByRole("dialog", { name: "Background tasks" });
  vi.spyOn(panel, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        x: parseFloat(panel.style.left || "300"),
        y: parseFloat(panel.style.top || "200"),
        width: parseFloat(panel.style.width || "460"),
        height: parseFloat(panel.style.height || "300"),
      }) as DOMRect,
  );
  vi.spyOn(panel, "getClientRects").mockImplementation(
    () => [panel.getBoundingClientRect()] as unknown as DOMRectList,
  );
  return panel;
}

it("moves and resizes from the keyboard, restores on reopen and resets the saved layout", () => {
  render(<FileTransfers />);
  mockPanelRect();
  fireEvent.keyDown(screen.getByRole("button", { name: "Background tasks" }), {
    key: "ArrowLeft",
  });
  expect(useTransferPanel.getState().bounds?.x).toBe(290);
  fireEvent.keyDown(screen.getByRole("button", { name: /Resize panel/ }), {
    key: "ArrowDown",
    shiftKey: true,
  });
  expect(useTransferPanel.getState().bounds?.height).toBe(301);
  const saved = useTransferPanel.getState().bounds;
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  act(() => useTransferPanel.getState().show());
  const panel = screen.getByRole("dialog", { name: "Background tasks" });
  expect(panel.style.left).toBe(`${saved?.x}px`);
  expect(panel.style.height).toBe("301px");
  fireEvent.click(screen.getByRole("button", { name: "Reset panel layout" }));
  expect(useTransferPanel.getState().bounds).toBeNull();
  expect(localStorage.getItem("tunnelde.transferPanel.bounds")).toBeNull();
  expect(panel.style.left).toBe("");
});

it("clamps a restored layout and repositions it when the viewport shrinks", () => {
  useTransferPanel.setState({ bounds: { x: 2000, y: 2000, width: 460, height: 300 } });
  render(<FileTransfers />);
  const panel = mockPanelRect();
  expect(parseFloat(panel.style.left) + parseFloat(panel.style.width)).toBeLessThanOrEqual(
    innerWidth,
  );
  expect(parseFloat(panel.style.top) + parseFloat(panel.style.height)).toBeLessThanOrEqual(
    innerHeight,
  );
  fireEvent(window, new Event("resize"));
  expect(useTransferPanel.getState().bounds?.x).toBe(parseFloat(panel.style.left));
});

it("previews pointer movement without persisting each step and Escape cancels without closing", async () => {
  render(<FileTransfers />);
  const panel = mockPanelRect();
  const handle = screen.getByRole("button", { name: "Background tasks" });
  Object.assign(handle, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  const pointer = (name: string, x: number, y: number) => {
    const event = new MouseEvent(name, {
      bubbles: true,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: name === "pointerup" ? 0 : 1,
    });
    Object.defineProperty(event, "pointerId", { value: 1 });
    fireEvent(handle, event);
  };
  pointer("pointerdown", 350, 220);
  expect(viewIsBusy()).toBe(true);
  pointer("pointermove", 250, 120);
  await waitFor(() => expect(panel.style.left).toBe("200px"));
  expect(useTransferPanel.getState().bounds).toBeNull();
  fireEvent.keyDown(handle, { key: "Escape" });
  expect(useTransferPanel.getState().open).toBe(true);
  expect(panel.style.left).toBe("");
  expect(document.body.style.cursor).toBe("");
  expect(viewIsBusy()).toBe(false);
  pointer("pointerdown", 350, 220);
  pointer("pointermove", 250, 120);
  pointer("pointerup", 250, 120);
  expect(useTransferPanel.getState().bounds).toMatchObject({ x: 200, y: 100 });
  expect(viewIsBusy()).toBe(false);
});
