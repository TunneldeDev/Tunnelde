import { describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api/ipc";

import { undoEditorEdit } from "@/store/editors";

import { useToasts } from "@/store/ui/toasts";

import { deferred, id, state } from "./editors.testSupport";
describe("editor requests", () => {
  it("keeps an explicit encoding after reconnect when the unchanged bytes decode correctly", async () => {
    await state().open(id, "s1", "/a.txt");
    vi.mocked(api.sftpReadText).mockResolvedValueOnce({
      content: "中文",
      size: 4,
      encoding: "big5",
      bom: false,
    });
    expect(await state().reopen(id, "big5")).toBe(true);
    state().change(id, "中文 draft");
    state().markDisconnected("s1");
    vi.mocked(api.sftpReadText).mockResolvedValueOnce({
      content: "中文",
      size: 4,
      encoding: "big5",
      bom: false,
    });
    expect(await state().reconnect(id, "s2")).toBe("ready");
    expect(api.sftpReadText).toHaveBeenLastCalledWith("s2", "/a.txt", "big5");
    expect(state().entries[id]).toMatchObject({
      content: "中文 draft",
      baseline: "中文",
      encoding: "big5",
      baselineEncoding: "big5",
      disconnected: false,
    });
  });

  it("allows a safe explicit retry after initial decoding fails and clears the error", async () => {
    vi.mocked(api.sftpReadText)
      .mockRejectedValueOnce({ code: "validation", message: "sftp.binaryFile" })
      .mockResolvedValueOnce({
        content: "hello",
        size: 10,
        encoding: "utf-16le",
        bom: false,
      });
    await state().open(id, "s1", "/utf16.txt");
    expect(state().entries[id]?.decodeError).toBe(true);
    expect(await state().reopen(id, "utf-16le")).toBe(true);
    expect(api.sftpReadText).toHaveBeenLastCalledWith("s1", "/utf16.txt", "utf-16le");
    expect(state().entries[id]).toMatchObject({
      content: "hello",
      baseline: "hello",
      encoding: "utf-16le",
      baselineLoaded: true,
      error: null,
      decodeError: false,
    });
    state().change(id, "changed");
    expect(await state().save(id)).toBe(true);
  });

  it("clears a decode error after a failed retry and keeps retrying allowed", async () => {
    vi.mocked(api.sftpReadText)
      .mockRejectedValueOnce({ code: "validation", message: "sftp.binaryFile" })
      .mockRejectedValueOnce({ code: "validation", message: "sftp.unsupportedEncoding" })
      .mockResolvedValueOnce({
        content: "hello",
        size: 10,
        encoding: "utf-16le",
        bom: false,
      });
    await state().open(id, "s1", "/utf16.txt");
    expect(await state().reopen(id, "utf-8")).toBe(false);
    expect(state().entries[id]).toMatchObject({ error: expect.any(String), decodeError: true });
    expect(await state().reopen(id, "utf-16le")).toBe(true);
    expect(state().entries[id]).toMatchObject({
      content: "hello",
      error: null,
      decodeError: false,
    });
  });

  it("does not retry unrelated initial read failures", async () => {
    vi.mocked(api.sftpReadText).mockRejectedValueOnce({
      code: "ssh",
      message: "sftp.fileTooLarge",
    });
    await state().open(id, "s1", "/large.txt");
    expect(state().entries[id]?.decodeError).toBe(false);
    expect(await state().reopen(id, "utf-8")).toBe(false);
    expect(api.sftpReadText).toHaveBeenCalledTimes(1);
  });

  it("auto-detects on first reconnect after the initial open was disconnected", async () => {
    const initial = deferred<{ content: string; size: number }>();
    vi.mocked(api.sftpReadText).mockReturnValueOnce(initial.promise);
    const opening = state().open(id, "s1", "/legacy.txt");
    state().markDisconnected("s1");
    await opening;
    expect(state().entries[id]).toMatchObject({
      encoding: "utf-8",
      bom: false,
      baselineLoaded: false,
      disconnected: true,
    });
    vi.mocked(api.sftpReadText).mockResolvedValueOnce({
      content: "中文",
      size: 8,
      encoding: "gb18030",
      bom: true,
    });
    expect(await state().reconnect(id, "s2")).toBe("ready");
    expect(api.sftpReadText).toHaveBeenLastCalledWith("s2", "/legacy.txt", undefined);
    expect(state().entries[id]).toMatchObject({
      content: "中文",
      baseline: "中文",
      encoding: "gb18030",
      bom: true,
      baselineEncoding: "gb18030",
      baselineBom: true,
      baselineLoaded: true,
    });
  });

  it("does not allow edits or saves while an initial decode is unresolved", async () => {
    vi.mocked(api.sftpReadText).mockRejectedValueOnce({
      code: "validation",
      message: "sftp.binaryFile",
    });
    await state().open(id, "s1", "/binary.txt");
    state().change(id, "replacement");
    expect(state().entries[id]?.content).toBe("");
    expect(await state().save(id)).toBe(false);
  });

  it.each(["original", "new disk contents"])(
    "adopts remote changes in a clean tab on reconnect: %s",
    async (content) => {
      await state().open(id, "s1", "/a.txt");
      state().change(id, "previous draft");
      expect(undoEditorEdit(id)).toBe(true);
      state().markDisconnected("s1");
      vi.mocked(api.sftpReadText).mockResolvedValue({
        content,
        size: 8,
        encoding: "utf-8",
        bom: true,
      });
      expect(await state().reconnect(id, "s2")).toBe("ready");
      expect(state().entries[id]).toMatchObject({
        content,
        baseline: content,
        bom: true,
        baselineEncoding: "utf-8",
        baselineBom: true,
      });
      expect(state().isDirty(id)).toBe(false);
      expect(undoEditorEdit(id, true)).toBe(false);
      expect(api.sftpWriteText).not.toHaveBeenCalled();
    },
  );

  it("keeps an encoding-only draft until the user accepts reconnecting to a changed file", async () => {
    await state().open(id, "s1", "/a.txt");
    state().changeSaveEncoding(id, "utf-16le");
    state().markDisconnected("s1");
    vi.mocked(api.sftpReadText).mockResolvedValue({
      content: "updated",
      size: 7,
      encoding: "utf-8",
      bom: false,
    });
    expect(await state().reconnect(id, "s2")).toBe("conflict");
    expect(await state().reconnect(id, "s2", true)).toBe("ready");
    expect(state().entries[id]).toMatchObject({
      content: "original",
      baseline: "updated",
      encoding: "utf-16le",
      baselineEncoding: "utf-8",
    });
    expect(api.sftpWriteText).not.toHaveBeenCalled();
  });

  it("keeps a disconnected draft and requires approval for a changed remote file", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "local draft");
    state().markDisconnected("s1");
    expect(await state().save(id)).toBe(false);
    vi.mocked(api.sftpReadText).mockResolvedValue({
      content: "remote change",
      size: 13,
    });
    expect(await state().reconnect(id, "s2")).toBe("conflict");
    expect(state().entries[id]?.disconnected).toBe(true);
    expect(state().entries[id]?.content).toBe("local draft");
    expect(await state().reconnect(id, "s2", true)).toBe("ready");
    expect(state().entries[id]?.baseline).toBe("remote change");
    expect(state().entries[id]?.sessionId).toBe("s2");
    expect(api.sftpWriteText).not.toHaveBeenCalled();
  });

  it("allows the reopened document to save while an old write still runs and settles", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "old draft");
    const oldWrite = deferred<void>();
    const newWrite = deferred<void>();
    vi.mocked(api.sftpWriteText)
      .mockReturnValueOnce(oldWrite.promise)
      .mockReturnValueOnce(newWrite.promise);
    const oldSave = state().save(id);
    // Same tab reuse without discard used to keep the old promise forever.
    await state().open(id, "s2", "/different.txt");
    state().change(id, "new draft");
    const newSave = state().save(id);
    expect(newSave).not.toBe(oldSave);
    expect(api.sftpWriteText).toHaveBeenLastCalledWith(
      "s2",
      "/different.txt",
      "new draft",
      "original",
      "utf-8",
      false,
      "utf-8",
      false,
    );
    oldWrite.resolve();
    expect(await oldSave).toBe(false);
    expect(state().save(id)).toBe(newSave);
    expect(state().entries[id]).toMatchObject({
      saving: true,
      baseline: "original",
      content: "new draft",
    });
    newWrite.resolve();
    expect(await newSave).toBe(true);
    state().change(id, "next draft");
    expect(await state().save(id)).toBe(true);
    expect(api.sftpWriteText).toHaveBeenCalledTimes(3);
  });

  it("does not retain a rejected synchronous save after the failure is fixed", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "draft");
    vi.mocked(api.sftpWriteText).mockImplementationOnce(() => {
      throw new Error("IPC unavailable");
    });
    expect(await state().save(id)).toBe(false);
    expect(await state().save(id)).toBe(true);
    expect(api.sftpWriteText).toHaveBeenCalledTimes(2);
  });

  it("settles a disconnected initial load without waiting for its old IPC and fills it on reconnect", async () => {
    const oldRead = deferred<{ content: string; size: number }>();
    vi.mocked(api.sftpReadText).mockReturnValueOnce(oldRead.promise);
    const initial = state().open(id, "s1", "/a.txt");
    state().markDisconnected("s1");
    await initial;
    expect(state().entries[id]).toMatchObject({
      loading: false,
      disconnected: true,
      baselineLoaded: false,
    });
    expect(await state().reconnect(id, "s2")).toBe("ready");
    expect(state().entries[id]).toMatchObject({
      content: "original",
      baseline: "original",
      loading: false,
      disconnected: false,
      baselineLoaded: true,
    });
    oldRead.resolve({ content: "stale", size: 5 });
    await new Promise<void>((done) => setTimeout(done, 0));
    expect(state().entries[id]?.content).toBe("original");
  });

  it("preserves a draft made after an interrupted initial read when reconnecting", async () => {
    const read = deferred<{ content: string; size: number }>();
    vi.mocked(api.sftpReadText).mockReturnValueOnce(read.promise);
    const initial = state().open(id, "s1", "/a.txt");
    state().markDisconnected("s1");
    await initial;
    state().change(id, "disconnected draft");
    expect(await state().reconnect(id, "s2")).toBe("ready");
    expect(state().entries[id]).toMatchObject({
      content: "disconnected draft",
      baseline: "original",
      loading: false,
    });
    read.resolve({ content: "late", size: 4 });
    expect(await state().save(id)).toBe(true);
    expect(api.sftpWriteText).toHaveBeenCalledWith(
      "s2",
      "/a.txt",
      "disconnected draft",
      "original",
      "utf-8",
      false,
      "utf-8",
      false,
    );
  });

  it("lets the latest reconnect intent win and suppresses older failures", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "local draft");
    state().markDisconnected("s1");
    const older = deferred<{ content: string; size: number }>();
    const newer = deferred<{
      content: string;
      size: number;
      encoding: "utf-8";
      bom: boolean;
    }>();
    vi.mocked(api.sftpReadText)
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    const first = state().reconnect(id, "s2");
    const second = state().reconnect(id, "s3");
    expect(await first).toBe("failed");
    newer.resolve({ content: "original", size: 8, encoding: "utf-8", bom: false });
    expect(await second).toBe("ready");
    useToasts.setState({ items: [] });
    older.reject(new Error("stale connection failure"));
    await new Promise<void>((done) => setTimeout(done, 0));
    expect(useToasts.getState().items).toHaveLength(0);
    expect(state().entries[id]).toMatchObject({
      sessionId: "s3",
      content: "local draft",
      baseline: "original",
    });
  });
});
