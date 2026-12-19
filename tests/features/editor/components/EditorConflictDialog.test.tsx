import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { EditorConflictDialog } from "@/features/editor/components/EditorConflictDialog";
import { api } from "@/lib/api/ipc";
import { useEditors } from "@/store/editors";

beforeEach(async () => {
  for (const key of Object.keys(useEditors.getState().entries)) useEditors.getState().discard(key);
  vi.spyOn(api, "sftpReadText").mockResolvedValue({
    content: "original",
    size: 8,
    encoding: "utf-8",
    bom: false,
  });
  await useEditors.getState().open("review", "session", "/note.txt");
  useEditors.getState().change("review", "unsaved draft");
  vi.mocked(api.sftpReadText).mockResolvedValue({
    content: "external update",
    size: 15,
    encoding: "utf-16le",
    bom: true,
  });
  vi.spyOn(api, "sftpWriteText").mockResolvedValue(undefined);
});

it("compares the actual disk text and retains the draft when dismissed", async () => {
  const onClose = vi.fn();
  render(<EditorConflictDialog tabId="review" onClose={onClose} />);
  await screen.findByDisplayValue("external update");
  expect(screen.getByDisplayValue("unsaved draft")).toBeTruthy();
  const disk = screen.getByDisplayValue("external update");
  const draft = screen.getByDisplayValue("unsaved draft");
  expect(disk.classList.contains("td-code-editor")).toBe(true);
  expect(draft.classList.contains("td-code-editor")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(useEditors.getState().entries.review?.content).toBe("unsaved draft");
  expect(api.sftpWriteText).not.toHaveBeenCalled();
});

it("only replaces the disk version the user actually reviewed", async () => {
  const onClose = vi.fn();
  render(<EditorConflictDialog tabId="review" onClose={onClose} />);
  await screen.findByDisplayValue("external update");
  fireEvent.click(screen.getByRole("button", { name: "Replace disk version" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(useEditors.getState().entries.review).toMatchObject({
    baseline: "unsaved draft",
    baselineEncoding: "utf-8",
    baselineBom: false,
  });
  expect(api.sftpWriteText).toHaveBeenCalledWith(
    "session",
    "/note.txt",
    "unsaved draft",
    "external update",
    "utf-8",
    false,
    "utf-16le",
    true,
  );
});

it("reloads the encoding and BOM of the reviewed disk version", async () => {
  const onClose = vi.fn();
  render(<EditorConflictDialog tabId="review" onClose={onClose} />);
  await screen.findByDisplayValue("external update");
  expect(screen.getByText("utf-16le")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Reload from disk" }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(useEditors.getState().entries.review).toMatchObject({
    content: "external update",
    baseline: "external update",
    encoding: "utf-16le",
    bom: true,
  });
});

it("reads the reviewed baseline with its baseline encoding", async () => {
  useEditors.setState((state) => ({
    entries: {
      ...state.entries,
      review: {
        ...state.entries.review!,
        encoding: "gb18030",
        bom: false,
        baselineEncoding: "big5",
        baselineBom: false,
      },
    },
  }));
  render(<EditorConflictDialog tabId="review" onClose={vi.fn()} />);
  await screen.findByDisplayValue("external update");
  expect(api.sftpReadText).toHaveBeenLastCalledWith("session", "/note.txt", "big5");
});

it("keeps replacement disabled when the latest disk version could not be read", async () => {
  vi.mocked(api.sftpReadText).mockRejectedValueOnce({
    code: "ssh",
    message: "sftp.reconnectRequired",
  });
  render(<EditorConflictDialog tabId="review" onClose={vi.fn()} />);
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: "Replace disk version" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.getByRole("button", { name: "Reload from disk" })).toHaveProperty("disabled", true);
  expect(useEditors.getState().entries.review?.content).toBe("unsaved draft");
  fireEvent.click(screen.getByRole("button", { name: "Refresh comparison" }));
  await screen.findByDisplayValue("external update");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Replace disk version" })).toHaveProperty(
    "disabled",
    false,
  );
  expect(api.sftpWriteText).not.toHaveBeenCalled();
});

it("requires a fresh comparison when the draft changes and writes only the refreshed pair", async () => {
  render(<EditorConflictDialog tabId="review" onClose={vi.fn()} />);
  await screen.findByDisplayValue("external update");
  act(() => useEditors.getState().change("review", "new draft"));
  const replace = screen.getByRole("button", { name: "Replace disk version" });
  expect(replace).toHaveProperty("disabled", true);
  vi.mocked(api.sftpReadText).mockResolvedValue({
    content: "new disk",
    size: 8,
    encoding: "utf-8",
    bom: false,
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh comparison" }));
  await screen.findByDisplayValue("new disk");
  expect(screen.getByDisplayValue("new draft")).toBeTruthy();
  expect(api.sftpWriteText).not.toHaveBeenCalled();
  fireEvent.click(replace);
  await waitFor(() =>
    expect(api.sftpWriteText).toHaveBeenCalledWith(
      "session",
      "/note.txt",
      "new draft",
      "new disk",
      "utf-8",
      false,
      "utf-8",
      false,
    ),
  );
});

it("reviews settings through the current owner snapshot and rejects a stale reload without file IO", async () => {
  const { useWorkspace } = await import("@/store/workspace");
  const { useSettings } = await import("@/store/preferences/settings");
  const { SETTINGS_EDITOR_ID, settingsJsonText } = await import("@/store/editors/settingsDocument");
  const localRead = vi.spyOn(api, "localReadText");
  useWorkspace.getState().openSettingsEditor();
  useEditors.getState().change(SETTINGS_EDITOR_ID, '{"monoFontSize":21}');
  const onClose = vi.fn();
  render(<EditorConflictDialog tabId={SETTINGS_EDITOR_ID} onClose={onClose} />);
  await waitFor(() =>
    expect(
      (screen.getByRole("textbox", { name: /Current settings/ }) as HTMLTextAreaElement).value,
    ).toBe(settingsJsonText()),
  );
  act(() =>
    useSettings.setState({ settings: { ...useSettings.getState().settings, monoFontSize: 24 } }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Reload current settings" }));
  await screen.findByRole("alert");
  expect(onClose).not.toHaveBeenCalled();
  expect(useEditors.getState().entries[SETTINGS_EDITOR_ID]?.content).toBe('{"monoFontSize":21}');
  expect(localRead).not.toHaveBeenCalled();
});
