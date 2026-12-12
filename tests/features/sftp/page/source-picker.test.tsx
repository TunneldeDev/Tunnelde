import "./support";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { SftpPage } from "@/features/sftp/components/SftpPage";
import type { FsSource } from "@/lib/api/types";

import { useSsh } from "@/store/session/ssh";

import { useWorkspace } from "@/store/workspace";
import { useFileClipboard } from "@/store/files/fileClipboard";

import { api } from "@/lib/api/ipc";

import { useToasts } from "@/store/ui/toasts";
import { fsMock, session } from "./support";

describe("SftpPage source picker", () => {
  it("renames the file tab when the selected host changes", async () => {
    useSsh.setState({
      sessions: [session, { ...session, id: "session-2", hostId: "host-2", title: "other server" }],
    });
    useWorkspace.setState({
      tabs: [
        { id: "sftp:session-1", kind: "sftp", title: "web-01", hostId: "host-1", pinned: false },
      ],
    });
    render(<SftpPage sessionId="session-1" tabId="sftp:session-1" />);
    await screen.findByText("notes.txt");
    fireEvent.click(screen.getAllByRole("button", { name: "Source" })[1]!);
    fireEvent.click(
      within(screen.getByRole("listbox", { name: "Source" })).getByRole("option", {
        name: "other server",
      }),
    );
    expect(useWorkspace.getState().tabs[0]?.title).toBe("other server");
    await waitFor(() => expect(useWorkspace.getState().tabs[0]?.fileSessionId).toBe("session-2"));
    await waitFor(() =>
      expect(fsMock.list).toHaveBeenCalledWith({ kind: "remote", sessionId: "session-2" }, null),
    );
  });
  it("moves a cut file between sessions of the same host with a remote rename", async () => {
    useSsh.setState({ sessions: [session, { ...session, id: "session-2" }] });
    useFileClipboard.setState({
      clip: {
        source: { kind: "remote", sessionId: "session-2" },
        action: "cut",
        items: [{ path: "/tmp/source.txt", name: "source.txt", isDir: false }],
      },
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("readme.md");
    fireEvent.keyDown(screen.getAllByRole("listbox")[1]!, { key: "v", ctrlKey: true });
    await waitFor(() =>
      expect(fsMock.rename).toHaveBeenCalledWith(
        { kind: "remote", sessionId: "session-1" },
        "/tmp/source.txt",
        "/srv/app/source.txt",
        false,
      ),
    );
    expect(fsMock.transfer).not.toHaveBeenCalled();
  });

  it("reports same-host move paths and opens its log while keeping the failed cut selection", async () => {
    const clip = {
      source: { kind: "remote", sessionId: "session-1" } as FsSource,
      action: "cut" as const,
      items: [{ path: "/other/move.txt", name: "move.txt", isDir: false }],
    };
    useFileClipboard.setState({ clip });
    useToasts.setState({ items: [] });
    fsMock.rename.mockRejectedValue({
      code: "ssh",
      message: "Remote move/rename failed",
      details: {
        operation: "rename",
        from: "/other/move.txt",
        to: "/srv/app/move.txt",
        statusCode: 4,
        serverMessage: "Failure",
        reason: "Failure: Failure",
      },
    });
    const openLog = vi.spyOn(api, "openLatestLog").mockResolvedValueOnce(undefined);
    try {
      render(<SftpPage sessionId="session-1" />);
      await screen.findByText("readme.md");
      fsMock.list.mockClear();
      fireEvent.keyDown(screen.getAllByRole("listbox")[1]!, { key: "v", ctrlKey: true });
      await waitFor(() => expect(useToasts.getState().items).toHaveLength(1));
      const notice = useToasts.getState().items[0]!;
      expect(notice.message).toContain("/other/move.txt");
      expect(notice.message).toContain("/srv/app/move.txt");
      expect(notice.message).toContain("SFTP 4");
      expect(notice.message).not.toContain("Failure: Failure");
      expect(notice.action?.label).toBe("Open original log");
      await notice.action!.onClick();
      expect(openLog).toHaveBeenCalledOnce();
      expect(useFileClipboard.getState().clip).toBe(clip);
      expect(fsMock.transfer).not.toHaveBeenCalled();
      expect(fsMock.remove).not.toHaveBeenCalled();
      await waitFor(() => expect(fsMock.list.mock.calls.length).toBeGreaterThan(1));
    } finally {
      openLog.mockRestore();
    }
  });

  it("lists one row per host even when the host has several sessions", () => {
    useSsh.setState({ sessions: [session, { ...session, id: "session-2" }] });
    render(<SftpPage sessionId="session-1" />);

    const picker = screen.getAllByRole("button", { name: "Source" })[0]!;
    fireEvent.click(picker);

    const popup = screen.getByRole("listbox", { name: "Source" });
    const labels = within(popup)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(labels).toEqual(["This computer", "web-01"]);
  });

  it("keeps old and new addresses separate when a saved host is edited", async () => {
    useSsh.setState({
      sessions: [session, { ...session, id: "session-2", address: "root@10.0.0.6:22" }],
    });
    useFileClipboard.setState({
      clip: {
        source: { kind: "remote", sessionId: "session-2" },
        action: "cut",
        items: [{ path: "/tmp/source.txt", name: "source.txt", isDir: false }],
      },
    });
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("readme.md");
    fireEvent.click(screen.getAllByRole("button", { name: "Source" })[0]!);
    const popup = screen.getByRole("listbox", { name: "Source" });
    expect(within(popup).getByRole("option", { name: "web-01 (root@10.0.0.5:22)" })).toBeTruthy();
    expect(within(popup).getByRole("option", { name: "web-01 (root@10.0.0.6:22)" })).toBeTruthy();
    fireEvent.keyDown(screen.getAllByRole("listbox", { name: "Files" })[1]!, {
      key: "v",
      ctrlKey: true,
    });
    await waitFor(() => expect(fsMock.transfer).toHaveBeenCalled());
    expect(fsMock.rename).not.toHaveBeenCalled();
  });
});
