import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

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

import { useWorkspace } from "@/store/workspace";

import { useSsh } from "@/store/session/ssh";

import { TransferLocation } from "@/features/sftp/transfers/TransferLocation";

import { registerBackgroundTaskSources } from "@/app/backgroundTaskSources";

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

it.each(["unknown", "rejected"] as const)(
  "retained %s cleanup shows its exact path without transfer progress or a connection dialog",
  async (settlement) => {
    const item = {
      ...useTransfers.getState().items[0]!,
      retainedCreation: true,
      retainedSettlement: settlement,
      status: "cleanupPending" as const,
      toHostId: "disconnected-host",
      fromHostId: null,
      toAddress: "user@server:22",
      toPath: "/target/file",
      artifactRecovery: "/target/.old.stage",
      error:
        settlement === "unknown" ? "sftp.retainedCreationUnknown" : "sftp.retainedCreationSettled",
    };
    useTransfers.setState({ items: [item] });
    const clear = vi
      .spyOn(transferApi, "clear")
      .mockResolvedValue(settlement === "rejected" ? null : item);
    render(<FileTransfers />);
    expect(screen.getByRole("article", { name: "Temporary directory · file" })).toBeTruthy();
    expect(screen.getByText("user@server:22:/target/.old.stage")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume transfer" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Temporary directory · file" }));
    expect(screen.queryByText(/Remaining:/)).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry cleanup" })));
    expect(clear).toHaveBeenCalledWith("job");
    expect(screen.queryByRole("dialog", { name: /Connect|连接/ })).toBeNull();
    if (settlement === "rejected") {
      expect(screen.queryByRole("article")).toBeNull();
    } else {
      expect(screen.getByRole("article", { name: "Temporary directory · file" })).toBeTruthy();
    }
  },
);

it("applies a task limit and retains it across progress events", async () => {
  const save = vi.spyOn(transferApi, "setSpeedLimit").mockResolvedValue(undefined);
  render(<FileTransfers />);
  fireEvent.click(screen.getByRole("button", { name: "Task speed limit" }));
  const input = screen.getByRole("spinbutton");
  fireEvent.change(input, { target: { value: "128" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  expect(save).toHaveBeenCalledWith("job", 128);
  expect(screen.queryByRole("spinbutton")).toBeNull();
  const item = useTransfers.getState().items[0]!;
  act(() => useTransfers.getState().apply({ ...item, transferred: 500 }));
  expect(screen.getByText("Task limit: 128 KiB/s")).toBeTruthy();
  expect(useTransfers.getState().items[0]?.speedLimitKib).toBe(128);
});

it("explains preserved retained directory contents without misidentifying it as a transfer file", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "cleanupPending",
      retainedCreation: true,
      retainedSettlement: "created",
      artifactRecovery: "/old.stage",
      error: "sftp.transferArtifactUnrecognized",
    })),
  }));
  render(<FileTransfers />);
  expect(
    screen.getByText(/directory contains other data or has an unexpected type or permissions/),
  ).toBeTruthy();
  expect(screen.getByText("Needs review")).toBeTruthy();
  expect(screen.queryByText(/cannot be identified as this task's original file/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Resume transfer" })).toBeNull();
});

it("keeps cancellation and cleanup available for non-resumable clipboard uploads", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({ ...item, clipboardUpload: true })),
  }));
  render(<FileTransfers />);
  expect(screen.queryByRole("button", { name: "Pause transfer" })).toBeNull();
  expect(screen.getByRole("button", { name: "Cancel transfer" })).toBeTruthy();
  act(() =>
    useTransfers.getState().apply({ ...useTransfers.getState().items[0]!, status: "failed" }),
  );
  expect(screen.queryByRole("button", { name: "Resume transfer" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Remove transfer and clean temporary files" }),
  ).toBeTruthy();
});

it("shows plugin attribution and cancellation without offering pause or unauthorized retry", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({ ...item, pluginId: "uploader" })),
  }));
  render(<FileTransfers />);
  expect(screen.queryByRole("button", { name: "Pause transfer" })).toBeNull();
  expect(screen.getByRole("button", { name: "Cancel transfer" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "file" }));
  expect(screen.getByText("Started by plugin: uploader")).toBeTruthy();
  act(() =>
    useTransfers.getState().apply({ ...useTransfers.getState().items[0]!, status: "failed" }),
  );
  expect(screen.queryByRole("button", { name: "Resume transfer" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Remove transfer and clean temporary files" }),
  ).toBeTruthy();
});

it("Escape discards a draft without changing the active limit", () => {
  const save = vi.spyOn(transferApi, "setSpeedLimit").mockResolvedValue(undefined);
  render(<FileTransfers />);
  fireEvent.click(screen.getByRole("button", { name: "Task speed limit" }));
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "256" } });
  fireEvent.keyDown(screen.getByRole("spinbutton"), { key: "Escape" });
  expect(screen.queryByRole("spinbutton")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it("offers resume only for retained partial data and keeps cancelled cleanup retryable", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "cancelled",
      error: "sftp.cancelCleanupFailed",
    })),
  }));
  render(<FileTransfers />);
  fireEvent.click(screen.getByRole("button", { name: /Finished/ }));
  expect(screen.queryByRole("button", { name: "Resume transfer" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Remove transfer and clean temporary files" }),
  ).toBeTruthy();
  expect(screen.getByText(/Temporary data could not be fully removed/)).toBeTruthy();
});

it("shows a localized explanation when a directory move is rejected", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "failed",
      error: "sftp.directoryMoveUnavailable",
    })),
  }));
  render(<FileTransfers />);
  expect(
    screen.getByText(/Moving folders between sources is temporarily unavailable/),
  ).toBeTruthy();
  expect(screen.queryByText("sftp.directoryMoveUnavailable")).toBeNull();
});

it.each([
  ["sftp.moveRecoverySourcePresent", /an entry now exists at the source path/],
  ["sftp.moveRecoveryUnverified", /saved task cannot verify the current files/],
  ["sftp.moveSourceRetained", /source has been kept/],
  ["sftp.directoryMoveSourceChanged", /source folder contains new items/],
  ["sftp.namedStreamsMoveUnavailable", /source has Windows named data streams/],
])("explains interrupted source removal without expanding task details: %s", (error, message) => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "failed",
      error,
      fromPath: "/original/source.json",
      toPath: "/copied/target.json",
      fromAddress: "user@source:22",
      toAddress: "user@target:22",
    })),
  }));
  const { container } = render(<FileTransfers />);
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByText(error)).toBeNull();
  expect(container.querySelector(".transfer-task__details")).toBeTruthy();
  expect(screen.getByText("user@source:22:/original/source.json")).toBeTruthy();
  expect(screen.getByText("user@target:22:/copied/target.json")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Resume transfer" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Remove transfer and clean temporary files" }),
  ).toBeTruthy();
  expect(container.querySelectorAll(".transfer-task__details")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "file" }));
  expect(container.querySelectorAll(".transfer-task__details")).toHaveLength(2);
  expect(screen.getAllByText("user@source:22:/original/source.json")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "file" }));
  expect(container.querySelectorAll(".transfer-task__details")).toHaveLength(1);
  expect(screen.getByText("user@source:22:/original/source.json")).toBeTruthy();
});

it("keeps ordinary failed transfers resumable and their details collapsed", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "failed",
      error: "sftp.transferTimedOut",
    })),
  }));
  const { container } = render(<FileTransfers />);
  expect(screen.getByRole("button", { name: "Resume transfer" })).toBeTruthy();
  expect(container.querySelector(".transfer-task__details")).toBeNull();
});

it("shows preserved backup copies as needing review and does not offer transfer retry", () => {
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "failed",
      error: "sftp.backupPreserved",
      backupRecovery: { backup: "/remote/.backup", destination: "/remote/file" },
    })),
  }));
  render(<FileTransfers />);
  expect(screen.getByText("Needs review")).toBeTruthy();
  expect(screen.getByText(/destination was written/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Resume transfer" })).toBeNull();
  expect(screen.getByText("/remote/.backup")).toBeTruthy();
  expect(screen.getByText("/remote/file")).toBeTruthy();
});

it("opens local recovery folders inside the application", () => {
  const open = vi.spyOn(useWorkspace.getState(), "openFilePane").mockReturnValue("files:review");
  const item = { ...useTransfers.getState().items[0]!, fromHostId: null, fromSession: null };
  render(
    <TransferLocation
      item={item}
      side="from"
      path={"C:\\work\\source.txt"}
      label="Source"
      inspect
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open source location" }));
  expect(open).toHaveBeenCalledWith(
    {
      source: { kind: "local" },
      path: "C:\\work",
      ownerSessionId: "local",
      remoteIdentity: undefined,
    },
    "This computer",
  );
});

it("explains pending directory acknowledgement and permits a later cleanup retry", async () => {
  const clear = vi.spyOn(transferApi, "clear").mockResolvedValue(null);
  useTransfers.setState((state) => ({
    items: state.items.map((item) => ({
      ...item,
      status: "cleanupPending",
      error: "sftp.transferCreationUnconfirmed",
      artifactRecovery: "/tmp/.tunnelde-job.stage",
    })),
  }));
  render(<FileTransfers />);
  expect(screen.getByText(/server has not confirmed creation/)).toBeTruthy();
  expect(screen.getByText(/removing the directory yourself does not confirm/)).toBeTruthy();
  expect(screen.getByText("/tmp/.tunnelde-job.stage")).toBeTruthy();
  expect(screen.queryByText("Needs review")).toBeNull();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry cleanup" })));
  expect(clear).toHaveBeenCalled();
});

it.each(["failed", "cleanupPending"] as const)(
  "preserves an unrecognized staging file and exposes its exact inspection folder: %s",
  async (status) => {
    const clear = vi.spyOn(transferApi, "clear").mockResolvedValue(null);
    const resume = vi.spyOn(transferApi, "resume").mockResolvedValue(undefined);
    const open = vi.spyOn(useWorkspace.getState(), "openFilePane").mockReturnValue("files:review");
    useTransfers.setState((state) => ({
      items: state.items.map((item) => ({
        ...item,
        status,
        error: "sftp.transferArtifactUnrecognized",
        artifactRecovery: "C:\\downloads\\.tunnelde-job.part",
        toSession: null,
        toHostId: null,
      })),
    }));
    render(<FileTransfers />);
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(screen.getByText(/cannot be identified as this task's original file/)).toBeTruthy();
    expect(screen.getByText("C:\\downloads\\.tunnelde-job.part")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resume transfer" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Temporary file to inspect folder" }));
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        source: { kind: "local" },
        path: "C:\\downloads",
        ownerSessionId: "local",
      }),
      "This computer",
    );
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", {
          name:
            status === "cleanupPending"
              ? "Retry cleanup"
              : "Remove transfer and clean temporary files",
        }),
      ),
    );
    expect(clear).toHaveBeenCalledWith("job");
    expect(resume).not.toHaveBeenCalled();
  },
);
