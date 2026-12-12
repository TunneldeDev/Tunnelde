import "./support";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { SftpPage } from "@/features/sftp/components/SftpPage";

import { useDialogs } from "@/store/ui/dialogs";

import { useSsh } from "@/store/session/ssh";

import { useWorkspace } from "@/store/workspace";

import { columnPositions, dragColumn, fsMock, openPath, resizePointer, session } from "./support";

describe("SftpPage panels and columns", () => {
  it("records the current local path of a standalone panel for workspace restoration", async () => {
    const filePane = {
      source: { kind: "local" as const },
      path: "C:\\work",
      ownerSessionId: "session-1",
    };
    useWorkspace.setState({
      tabs: [
        {
          id: "files:test",
          kind: "sftp",
          title: "This computer",
          hostId: null,
          pinned: false,
          filePane,
        },
      ],
    });
    render(
      <SftpPage sessionId="session-1" single={filePane} tabId="files:test" scopeId="files:test" />,
    );
    await screen.findByText("src");
    fireEvent.doubleClick(screen.getByText("src"));
    await waitFor(() =>
      expect(useWorkspace.getState().tabs[0]?.filePane?.path).toBe("C:\\work\\src"),
    );
  });

  it("preserves a detached remote panel and its path when its session disconnects", async () => {
    const filePane = {
      source: { kind: "remote" as const, sessionId: session.id },
      path: "/srv/app",
      ownerSessionId: session.id,
      remoteIdentity: { hostId: session.hostId, address: session.address },
    };
    useWorkspace.setState({
      tabs: [
        {
          id: "files:offline",
          kind: "sftp",
          title: session.title,
          hostId: null,
          pinned: false,
          filePane,
        },
      ],
    });
    render(
      <SftpPage
        sessionId={session.id}
        single={filePane}
        tabId="files:offline"
        scopeId="files:offline"
      />,
    );
    await screen.findByText("readme.md");
    act(() => useSsh.setState({ sessions: [] }));
    await waitFor(() =>
      expect(useWorkspace.getState().tabs[0]?.filePane).toMatchObject({
        offline: true,
        path: "/srv/app",
        remoteIdentity: filePane.remoteIdentity,
      }),
    );
    expect(useWorkspace.getState().tabs[0]?.title).toBe(session.title);
  });

  it("does not persist an old local panel after switching it to a remote source", async () => {
    const filePane = {
      source: { kind: "local" as const },
      path: "C:\\work",
      ownerSessionId: "session-1",
    };
    useWorkspace.setState({
      tabs: [
        {
          id: "files:test",
          kind: "sftp",
          title: "This computer",
          hostId: null,
          pinned: false,
          filePane,
        },
      ],
    });
    render(
      <SftpPage sessionId="session-1" single={filePane} tabId="files:test" scopeId="files:test" />,
    );
    await screen.findByText("src");
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: "Source" })).getByRole("option", {
        name: "web-01",
      }),
    );
    expect(useWorkspace.getState().tabs[0]?.filePane?.source).toEqual({
      kind: "remote",
      sessionId: "session-1",
    });
    await screen.findByText("readme.md");
  });
  it("moves a panel out and retains the other panel in the original tab", async () => {
    const original = {
      id: "sftp:session-1",
      kind: "sftp" as const,
      title: "web-01",
      hostId: "host-1",
      pinned: false,
    };
    useWorkspace.setState({
      tabs: [original],
      panes: [{ id: "test-pane", tabIds: [original.id], activeId: original.id }],
      activePaneId: "test-pane",
      activeId: original.id,
      split: null,
      layout: { kind: "pane", paneId: "test-pane" },
    });
    render(<SftpPage sessionId="session-1" tabId={original.id} />);
    await screen.findByText("readme.md");
    await screen.findByText("notes.txt");
    fireEvent.click(screen.getAllByRole("button", { name: "Open as an independent panel" })[0]!);
    const tabs = useWorkspace.getState().tabs;
    const retained = tabs.find((tab) => tab.id === original.id);
    const detached = tabs.find((tab) => tab.id !== original.id);
    expect(retained?.filePane?.source).toEqual({ kind: "remote", sessionId: "session-1" });
    expect(retained?.filePane?.path).toBe("/srv/app");
    expect(detached?.filePane?.source).toEqual({ kind: "local" });
    expect(detached?.filePane?.path).toBe("C:\\work");
    expect(useWorkspace.getState().panes).toHaveLength(2);
  });
  it("independently configures visible columns and reorders headers", async () => {
    const { container } = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const panes = container.querySelectorAll<HTMLElement>(".sftp-pane");
    const local = panes[0]!;
    const remote = panes[1]!;
    fireEvent.click(within(local).getByRole("button", { name: "View options" }));
    const menuItem = screen.getByRole("menuitemcheckbox", { name: /Show column.*Type/i });
    fireEvent.click(menuItem);
    expect(local.querySelector(".sftp-columns__type")).toBeNull();
    expect(remote.querySelector(".sftp-columns__type")).toBeTruthy();
    dragColumn(local, "size", "name");
    expect([...local.querySelectorAll(".sftp-columns th")].map((el) => el.className)).toEqual([
      "sftp-columns__size",
      "sftp-columns__name",
      "sftp-columns__modified",
    ]);
    dragColumn(local, "size", "size");
    expect([...local.querySelectorAll(".sftp-columns th")].map((el) => el.className)).toEqual([
      "sftp-columns__size",
      "sftp-columns__name",
      "sftp-columns__modified",
    ]);
  });

  it("drags the label without sorting, retains the order on reopen and still sorts on the next click", async () => {
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const pane = document.querySelector<HTMLElement>(".sftp-pane")!;
    const name = pane.querySelector<HTMLElement>(".sftp-columns__name button")!;
    expect(name.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
    dragColumn(pane, "name", "modified", true);
    fireEvent.click(name, { detail: 1 });
    expect(name.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
    expect([...pane.querySelectorAll("th")].map((item) => item.dataset.columnKey)).toEqual([
      "type",
      "size",
      "modified",
      "name",
    ]);
    fireEvent(name, resizePointer("pointerdown", 475));
    fireEvent(window, resizePointer("pointerup", 477));
    fireEvent.click(name, { detail: 1 });
    expect(name.closest("th")?.getAttribute("aria-sort")).toBe("descending");
    view.unmount();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const reopened = document.querySelector<HTMLElement>(".sftp-pane")!;
    expect([...reopened.querySelectorAll("th")].map((item) => item.dataset.columnKey)).toEqual([
      "type",
      "size",
      "modified",
      "name",
    ]);
    expect(reopened.querySelector(".sftp-columns__name")?.getAttribute("aria-sort")).toBe(
      "descending",
    );
  });

  it.each(["Escape", "pointercancel", "blur", "outside", "unmount"])(
    "discards a column reorder on %s and clears its insertion marker",
    async (reason) => {
      const view = render(<SftpPage sessionId="session-1" />);
      await screen.findByText("notes.txt");
      const pane = document.querySelector<HTMLElement>(".sftp-pane")!;
      columnPositions(pane);
      const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(42);
      const name = pane.querySelector<HTMLElement>(".sftp-columns__name button")!;
      fireEvent(name, resizePointer("pointerdown", 150));
      fireEvent(window, resizePointer("pointermove", 475));
      act(() => frame.mock.calls[0]![0](0));
      expect(pane.querySelector("[data-column-drop]")?.getAttribute("data-column-drop")).toBe(
        "after",
      );
      if (reason === "Escape") fireEvent.keyDown(window, { key: "Escape" });
      else if (reason === "blur") fireEvent(window, new Event("blur"));
      else if (reason === "unmount") view.unmount();
      else fireEvent(window, resizePointer(reason === "outside" ? "pointerup" : reason, 1200));
      expect(pane.querySelector("[data-column-drop], [data-dragging]")).toBeNull();
      fireEvent(window, resizePointer("pointerup", 475));
      if (reason !== "unmount") view.unmount();
      render(<SftpPage sessionId="session-1" />);
      await screen.findByText("notes.txt");
      expect(
        [...document.querySelectorAll(".sftp-pane:first-child th")].map(
          (item) => (item as HTMLElement).dataset.columnKey,
        ),
      ).toEqual(["name", "type", "size", "modified"]);
    },
  );

  it("drops a header on either side and fits only that panel's column to its rendered text", async () => {
    const createRange = document.createRange.bind(document);
    vi.spyOn(document, "createRange").mockImplementation(() => {
      const range = createRange();
      Object.assign(range, {
        getBoundingClientRect: () => ({ width: range.toString().length * 8 }),
      });
      return range;
    });
    const rendered = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const pane = document.querySelector<HTMLElement>(".sftp-pane")!;
    const target = pane.querySelector<HTMLElement>(".sftp-columns__modified")!;
    const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(42);
    columnPositions(pane);
    fireEvent(pane.querySelector(".sftp-columns__name button")!, resizePointer("pointerdown", 150));
    fireEvent(window, resizePointer("pointermove", 475));
    act(() => frame.mock.calls[0]![0](0));
    expect(target.dataset.columnDrop).toBe("after");
    fireEvent(window, resizePointer("pointerup", 475));
    expect([...pane.querySelectorAll("th")].map((node) => node.className)).toEqual([
      "sftp-columns__type",
      "sftp-columns__size",
      "sftp-columns__modified",
      "sftp-columns__name",
    ]);
    expect(target.dataset.columnDrop).toBeUndefined();
    const name = within(pane).getByRole("separator", { name: "File sorting: Name" });
    fireEvent.keyDown(name, { key: "ArrowRight" });
    expect(name.getAttribute("aria-valuenow")).toBe("230");
    fireEvent.doubleClick(name);
    expect(name.getAttribute("aria-valuenow")).toBe("104");
    expect(
      document
        .querySelectorAll(".sftp-columns__name .sftp-columns__resize")[1]
        ?.getAttribute("aria-valuenow"),
    ).toBe("220");
    fireEvent.click(pane.querySelector(".sftp-columns__name button")!);
    expect(name.getAttribute("aria-valuenow")).toBe("104");
    rendered.unmount();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    expect(
      screen
        .getAllByRole("separator", { name: "File sorting: Name" })[0]
        ?.getAttribute("aria-valuenow"),
    ).toBe("104");
  });

  it("includes the icon and gap in the minimum name column width and retains it on reopen", async () => {
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const pane = document.querySelector<HTMLElement>(".sftp-pane")!;
    const handle = within(pane).getByRole("separator", { name: "File sorting: Name" });
    for (let i = 0; i < 5; i++) fireEvent.keyDown(handle, { key: "ArrowLeft", shiftKey: true });
    expect(handle.getAttribute("aria-valuenow")).toBe("56");
    expect(pane.style.getPropertyValue("--sftp-columns")).toBe("18px 32px 90px 90px 150px");
    view.unmount();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    expect(
      document.querySelector<HTMLElement>(".sftp-pane")!.style.getPropertyValue("--sftp-columns"),
    ).toBe("18px 32px 90px 90px 150px");
  });

  it("resizes only the owning pointer, keeps concurrent column preferences and persists the release pixel", async () => {
    const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(42);
    const view = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const pane = document.querySelector<HTMLElement>(".sftp-pane")!;
    const name = within(pane).getByRole("separator", { name: "File sorting: Name" });
    fireEvent(name, resizePointer("pointerdown", 100, 1, 2));
    fireEvent(window, resizePointer("pointerup", 400));
    expect(name.getAttribute("aria-valuenow")).toBe("220");
    fireEvent(name, resizePointer("pointerdown", 100));
    fireEvent(window, resizePointer("pointermove", 400, 2));
    fireEvent(window, resizePointer("pointerup", 400, 2));
    fireEvent(window, resizePointer("pointercancel", 400, 2));
    expect(name.getAttribute("aria-valuenow")).toBe("220");
    for (let x = 101; x <= 150; x++) fireEvent(window, resizePointer("pointermove", x));
    expect(frame).toHaveBeenCalledOnce();
    act(() => frame.mock.calls[0]![0](0));
    expect(name.getAttribute("aria-valuenow")).toBe("270");
    expect(pane.style.getPropertyValue("--sftp-columns")).toBe("18px 246px 90px 90px 150px");
    fireEvent.keyDown(within(pane).getByRole("separator", { name: "File sorting: Size" }), {
      key: "ArrowRight",
    });
    fireEvent(window, resizePointer("pointerup", 180.4));
    expect(pane.style.getPropertyValue("--sftp-columns")).toBe("18px 276px 90px 100px 150px");
    view.unmount();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    expect(
      document.querySelector<HTMLElement>(".sftp-pane")!.style.getPropertyValue("--sftp-columns"),
    ).toBe("18px 276px 90px 100px 150px");
  });

  it("cancels only the drag preview while retaining another column's keyboard adjustment", async () => {
    const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(42);
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const pane = document.querySelector<HTMLElement>(".sftp-pane")!;
    const name = within(pane).getByRole("separator", { name: "File sorting: Name" });
    fireEvent(name, resizePointer("pointerdown", 100));
    fireEvent(window, resizePointer("pointermove", 150));
    act(() => frame.mock.calls[0]![0](0));
    fireEvent.keyDown(within(pane).getByRole("separator", { name: "File sorting: Size" }), {
      key: "ArrowRight",
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(pane.style.getPropertyValue("--sftp-columns")).toBe("18px 196px 90px 100px 150px");
    expect(name.getAttribute("aria-valuenow")).toBe("220");
  });

  it.each(["pointercancel", "Escape", "blur", "unmount"])(
    "discards an unfinished column resize on %s and ignores its later release",
    async (reason) => {
      const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(42);
      const view = render(<SftpPage sessionId="session-1" />);
      await screen.findByText("notes.txt");
      const pane = document.querySelector<HTMLElement>(".sftp-pane")!;
      const handle = within(pane).getByRole("separator", { name: "File sorting: Name" });
      const before = pane.style.getPropertyValue("--sftp-columns");
      const minimum = pane.style.getPropertyValue("--sftp-min-width");
      fireEvent(handle, resizePointer("pointerdown", 100));
      fireEvent(window, resizePointer("pointermove", 150));
      act(() => frame.mock.calls[0]![0](0));
      expect(handle.getAttribute("aria-valuenow")).toBe("270");
      if (reason === "unmount") view.unmount();
      else if (reason === "Escape") fireEvent.keyDown(window, { key: "Escape" });
      else if (reason === "blur") fireEvent(window, new Event("blur"));
      else fireEvent(window, resizePointer(reason, 150));
      expect(pane.style.getPropertyValue("--sftp-columns")).toBe(before);
      expect(pane.style.getPropertyValue("--sftp-min-width")).toBe(minimum);
      expect(handle.getAttribute("aria-valuenow")).toBe("220");
      fireEvent(window, resizePointer("pointerup", 200));
      if (reason !== "unmount") view.unmount();
      render(<SftpPage sessionId="session-1" />);
      await screen.findByText("notes.txt");
      expect(
        document.querySelector<HTMLElement>(".sftp-pane")!.style.getPropertyValue("--sftp-columns"),
      ).toBe(before);
    },
  );

  it("uses macOS file shortcuts without deleting while typing", async () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    try {
      render(<SftpPage sessionId="session-1" />);
      fireEvent.click(await screen.findByText("notes.txt"));
      const local = screen.getAllByRole("listbox")[0]!;
      fireEvent.keyDown(local, { key: "Backspace" });
      expect(useDialogs.getState().confirm).not.toHaveBeenCalled();
      fireEvent.keyDown(local, { key: "Backspace", metaKey: true });
      expect(useDialogs.getState().confirm).toHaveBeenCalledOnce();
      expect(fsMock.remove).not.toHaveBeenCalled();
      fireEvent.keyDown(local, { key: "Enter" });
      const input = await screen.findByDisplayValue("notes.txt");
      fireEvent.keyDown(input, { key: "Backspace", metaKey: true });
      expect(useDialogs.getState().confirm).toHaveBeenCalledOnce();
    } finally {
      platform.mockRestore();
    }
  });
  it("resets hidden, reordered and resized columns only in the chosen pane and persists the reset", async () => {
    const { unmount } = render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    const pane = document.querySelector<HTMLElement>(".sftp-pane")!;
    fireEvent.keyDown(within(pane).getByRole("separator", { name: "File sorting: Name" }), {
      key: "ArrowRight",
    });
    fireEvent.click(within(pane).getByRole("button", { name: "View options" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Show column: Type" }));
    dragColumn(pane, "size", "name");
    expect(pane.querySelector("th")?.className).toBe("sftp-columns__size");
    expect(pane.style.getPropertyValue("--sftp-columns")).toContain("206px");
    fireEvent.click(within(pane).getByRole("button", { name: "View options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Reset panel view" }));
    expect(pane.style.getPropertyValue("--sftp-columns")).toBe("18px 196px 90px 90px 150px");
    expect([...pane.querySelectorAll("th")].map((entry) => entry.className)).toEqual([
      "sftp-columns__name",
      "sftp-columns__type",
      "sftp-columns__size",
      "sftp-columns__modified",
    ]);
    unmount();
    render(<SftpPage sessionId="session-1" />);
    await screen.findByText("notes.txt");
    expect(
      document.querySelector<HTMLElement>(".sftp-pane")!.style.getPropertyValue("--sftp-columns"),
    ).toBe("18px 196px 90px 90px 150px");
  });

  it.each(["Enter", "Escape"])(
    "returns path %s to the same pane's keyboard navigation",
    async (key) => {
      render(<SftpPage sessionId="session-1" />);
      await screen.findByText("readme.md");
      const input = openPath(1);
      fireEvent.keyDown(input, { key });
      const remote = screen.getAllByRole("listbox")[1]!;
      const proxy = within(remote).getByRole("textbox", {
        name: "Type to select a file or folder",
      });
      expect(document.activeElement).toBe(proxy);
      await waitFor(() => expect(remote.getAttribute("aria-busy")).toBe("false"));
      fireEvent.keyDown(proxy, { key: "Home" });
      expect(within(remote).getByRole("option", { selected: true }).textContent).toContain(
        "readme.md",
      );
    },
  );

  it.each(["rename", "file", "folder"] as const)(
    "returns cancelled %s to keyboard navigation without stealing focus on blur",
    async (operation) => {
      render(<SftpPage sessionId="session-1" />);
      fireEvent.click(await screen.findByText("notes.txt"));
      const local = screen.getAllByRole("listbox")[0]!;
      const start = () => {
        if (operation === "rename") fireEvent.keyDown(local, { key: "F2" });
        else
          fireEvent.click(
            screen.getAllByRole("button", {
              name: operation === "file" ? "New file" : "New folder",
            })[0]!,
          );
      };
      start();
      const input = local.querySelector<HTMLInputElement>(".sftp-row input")!;
      expect(document.activeElement).toBe(input);
      fireEvent.keyDown(input, { key: "Escape" });
      const proxy = within(local).getByRole("textbox", { name: "Type to select a file or folder" });
      expect(document.activeElement).toBe(proxy);
      fireEvent.keyDown(proxy, { key: "Home" });
      expect(within(local).getByRole("option", { selected: true }).textContent).toContain("src");
      start();
      const remote = screen.getAllByRole("listbox")[1]!;
      act(() => remote.focus());
      expect(local.querySelector(".sftp-row input")).toBeNull();
      expect(document.activeElement).toBe(
        within(remote).getByRole("textbox", { name: "Type to select a file or folder" }),
      );
    },
  );

  it.each(["rename", "create"] as const)(
    "keeps list focus after an unchanged %s",
    async (operation) => {
      render(<SftpPage sessionId="session-1" />);
      fireEvent.click(await screen.findByText("notes.txt"));
      const local = screen.getAllByRole("listbox")[0]!;
      if (operation === "rename") fireEvent.keyDown(local, { key: "F2" });
      else fireEvent.click(screen.getAllByRole("button", { name: "New file" })[0]!);
      fireEvent.keyDown(local.querySelector(".sftp-row input")!, { key: "Enter" });
      expect(document.activeElement).toBe(
        within(local).getByRole("textbox", { name: "Type to select a file or folder" }),
      );
      expect(fsMock.rename).not.toHaveBeenCalled();
      expect(fsMock.createFile).not.toHaveBeenCalled();
    },
  );
});
