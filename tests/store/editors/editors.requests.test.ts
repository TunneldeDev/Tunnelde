import { describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api/ipc";

import { editorDocument, undoEditorEdit } from "@/store/editors";

import { useToasts } from "@/store/ui/toasts";

import { deferred, id, state } from "./editors.testSupport";
describe("editor requests", () => {
  it("retains a cancelled save draft and reports cancellation as information", async () => {
    useToasts.setState({ items: [] });
    await state().open(id, "s1", "/a.txt");
    state().change(id, "my draft");
    vi.mocked(api.sftpWriteText).mockRejectedValueOnce({
      code: "validation",
      message: "editor.saveCancelled",
    });
    expect(await state().save(id)).toBe(false);
    expect(state().entries[id]).toMatchObject({
      content: "my draft",
      baseline: "original",
      saving: false,
      saveConflict: false,
      saveFailure: "Saving was cancelled. Your draft has been retained.",
    });
    expect(state().isDirty(id)).toBe(true);
    expect(useToasts.getState().items).toMatchObject([
      { variant: "info", message: "Saving was cancelled. Your draft has been retained." },
    ]);
  });

  it("retains a remote draft and baseline on conflict, then uses the reviewed disk as the next baseline", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "my draft");
    vi.mocked(api.sftpWriteText).mockRejectedValueOnce({
      code: "validation",
      message: "editor.remoteFileChanged",
    });
    expect(await state().save(id)).toBe(false);
    expect(state().entries[id]).toMatchObject({
      content: "my draft",
      baseline: "original",
      saveConflict: true,
      saving: false,
    });
    const review = editorDocument(id)!;
    expect(
      await state().resolveConflict(
        review,
        { content: "external edit", encoding: "utf-8", bom: false },
        "replace",
      ),
    ).toBe(true);
    expect(api.sftpWriteText).toHaveBeenLastCalledWith(
      "s1",
      "/a.txt",
      "my draft",
      "external edit",
      "utf-8",
      false,
      "utf-8",
      false,
    );
    expect(state().entries[id]).toMatchObject({
      content: "my draft",
      baseline: "my draft",
      saveConflict: false,
    });
  });

  it("refuses stale conflict decisions and allows undo after reloading from disk", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "my draft");
    const stale = editorDocument(id)!;
    state().change(id, "newer draft");
    expect(
      await state().resolveConflict(
        stale,
        { content: "external", encoding: "utf-8", bom: false },
        "replace",
      ),
    ).toBe(false);
    expect(api.sftpWriteText).not.toHaveBeenCalled();
    expect(state().entries[id]?.content).toBe("newer draft");
    expect(
      await state().resolveConflict(
        editorDocument(id)!,
        { content: "external", encoding: "utf-16le", bom: true },
        "reload",
      ),
    ).toBe(true);
    expect(state().isDirty(id)).toBe(false);
    expect(state().entries[id]).toMatchObject({ encoding: "utf-16le", bom: true });
    undoEditorEdit(id, false);
    expect(state().entries[id]).toMatchObject({ content: "newer draft", baseline: "external" });
    expect(state().isDirty(id)).toBe(true);
  });

  it.each([
    { sessionId: null as string | null, write: "localWriteText" as const },
    { sessionId: "s1" as string | null, write: "sftpWriteText" as const },
  ])(
    "replaces equal text into the selected format through $write and retries after failure",
    async ({ sessionId, write }) => {
      const tabId = sessionId === null ? "editor:format-local" : id;
      const read = {
        content: "hello",
        size: 5,
        encoding: "utf-8" as const,
        bom: false,
      };
      if (sessionId === null) {
        vi.spyOn(api, "localReadText").mockResolvedValue(read);
        vi.spyOn(api, "localWriteText").mockResolvedValue(undefined);
      } else vi.mocked(api.sftpReadText).mockResolvedValueOnce(read);
      const writeCall = vi.spyOn(api, write);
      writeCall.mockRejectedValueOnce({
        code: "validation",
        message: "editor.localFileChanged",
      });
      await state().open(tabId, sessionId, sessionId === null ? "/format.txt" : "/a.txt");
      state().change(tabId, "draft");
      const review = editorDocument(tabId)!;
      expect(
        await state().resolveConflict(
          review,
          { content: "draft", encoding: "utf-16le", bom: true },
          "replace",
        ),
      ).toBe(false);
      expect(writeCall).toHaveBeenCalledOnce();
      expect(state().isDirty(tabId)).toBe(true);
      expect(state().entries[tabId]).toMatchObject({
        content: "draft",
        baseline: "draft",
        encoding: "utf-8",
        bom: false,
        baselineEncoding: "utf-16le",
        baselineBom: true,
      });
      vi.mocked(writeCall).mockResolvedValueOnce(undefined);
      expect(await state().save(tabId)).toBe(true);
      expect(writeCall).toHaveBeenCalledTimes(2);
      expect(state().isDirty(tabId)).toBe(false);
      expect(state().entries[tabId]).toMatchObject({
        baselineEncoding: "utf-8",
        baselineBom: false,
      });
    },
  );

  it("keeps a same-text format-only draft dirty through a save failure", async () => {
    vi.spyOn(api, "localReadText").mockResolvedValue({
      content: "original",
      size: 8,
      encoding: "utf-8",
      bom: false,
    });
    vi.spyOn(api, "localWriteText").mockRejectedValueOnce({
      code: "validation",
      message: "editor.localFileChanged",
    });
    await state().open("format-only", null, "/format-only.txt");
    state().change("format-only", "draft");
    const review = editorDocument("format-only")!;
    await state().resolveConflict(
      review,
      { content: "draft", encoding: "utf-16le", bom: true },
      "replace",
    );
    expect(state().entries["format-only"]).toMatchObject({
      content: "draft",
      baseline: "draft",
      encoding: "utf-8",
      baselineEncoding: "utf-16le",
      saveConflict: true,
    });
    expect(state().isDirty("format-only")).toBe(true);
  });

  it("keeps the draft dirty after a failed reviewed replacement", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "my draft");
    vi.mocked(api.sftpWriteText).mockRejectedValueOnce({
      code: "ssh",
      message: "sftp.reconnectRequired",
    });
    expect(
      await state().resolveConflict(
        editorDocument(id)!,
        { content: "external", encoding: "utf-8", bom: false },
        "replace",
      ),
    ).toBe(false);
    expect(state().entries[id]).toMatchObject({
      content: "my draft",
      baseline: "external",
      saving: false,
    });
    expect(state().isDirty(id)).toBe(true);
  });
  it("opens and saves local documents without an SSH session, preserving drafts on conflict", async () => {
    const localId = "editor-local:C:\\work\\notes.txt";
    const path = "C:\\work\\notes.txt";
    vi.spyOn(api, "localReadText").mockResolvedValue({
      content: "original",
      size: 8,
      encoding: "utf-8",
      bom: false,
    });
    const write = vi.spyOn(api, "localWriteText").mockResolvedValue(undefined);
    await state().open(localId, null, path);
    state().change(localId, "draft");
    state().markDisconnected("s1");
    expect(await state().save(localId)).toBe(true);
    expect(write).toHaveBeenCalledWith(path, "draft", "original", "utf-8", false, "utf-8", false);
    state().change(localId, "new draft");
    write.mockRejectedValueOnce({ code: "validation", message: "editor.localFileChanged" });
    expect(await state().save(localId)).toBe(false);
    expect(state().entries[localId]).toMatchObject({ content: "new draft", baseline: "draft" });
    expect(state().isDirty(localId)).toBe(true);
    expect(api.sftpWriteText).not.toHaveBeenCalled();
  });

  it("reopens a clean document with an explicit encoding and saves using that metadata", async () => {
    await state().open(id, "s1", "/a.txt");
    vi.mocked(api.sftpReadText).mockResolvedValueOnce({
      content: "旧版中文",
      size: 8,
      encoding: "gb18030",
      bom: false,
    });
    expect(await state().reopen(id, "gb18030")).toBe(true);
    expect(api.sftpReadText).toHaveBeenLastCalledWith("s1", "/a.txt", "gb18030");
    expect(state().entries[id]).toMatchObject({
      content: "旧版中文",
      baseline: "旧版中文",
      encoding: "gb18030",
      bom: false,
    });
    state().change(id, "新版中文");
    expect(await state().save(id)).toBe(true);
    expect(state().entries[id]?.encoding).toBe("gb18030");
    expect(state().entries[id]?.bom).toBe(false);
    expect(api.sftpWriteText).toHaveBeenLastCalledWith(
      "s1",
      "/a.txt",
      "新版中文",
      "旧版中文",
      "gb18030",
      false,
      "gb18030",
      false,
    );
  });

  it("does not change encoding while the document has unsaved edits", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "draft");
    expect(await state().reopen(id, "big5")).toBe(false);
    expect(api.sftpReadText).toHaveBeenCalledTimes(1);
  });

  it("locks editing while reopening and preserves a draft typed after the operation settles", async () => {
    await state().open(id, "s1", "/a.txt");
    const read = deferred<{ content: string; size: number; encoding: "utf-8"; bom: boolean }>();
    vi.mocked(api.sftpReadText).mockReturnValueOnce(read.promise);
    const reopening = state().reopen(id, "gb18030");
    expect(state().entries[id]?.loading).toBe(true);
    state().change(id, "draft during reopen");
    expect(state().entries[id]?.content).toBe("original");
    read.resolve({ content: "重新读取", size: 12, encoding: "utf-8", bom: false });
    expect(await reopening).toBe(true);
    state().change(id, "draft after reopen");
    expect(state().entries[id]?.content).toBe("draft after reopen");
    expect(state().entries[id]?.baseline).toBe("重新读取");
    expect(state().entries[id]?.loading).toBe(false);
  });

  it("cannot save a file when opening rejected its text encoding", async () => {
    vi.mocked(api.sftpReadText).mockRejectedValueOnce({
      code: "ssh",
      message: "sftp.unsupportedEncoding",
    });
    await state().open(id, "s1", "/a.txt");
    expect(state().entries[id]?.loading).toBe(false);
    expect(state().entries[id]?.error).toBe(
      "The file could not be decoded with the selected text encoding",
    );
    state().change(id, "replacement text");
    expect(await state().save(id)).toBe(false);
    expect(api.sftpWriteText).not.toHaveBeenCalled();
  });

  it("keeps text typed during a save dirty and coalesces duplicate saves", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "first");
    const write = deferred<void>();
    vi.mocked(api.sftpWriteText).mockReturnValue(write.promise);
    const first = state().save(id);
    const repeated = state().save(id);
    expect(first).toBe(repeated);
    state().change(id, "second");
    write.resolve();
    expect(await first).toBe(true);
    expect(api.sftpWriteText).toHaveBeenCalledTimes(1);
    expect(api.sftpWriteText).toHaveBeenCalledWith(
      "s1",
      "/a.txt",
      "first",
      "original",
      "utf-8",
      false,
      "utf-8",
      false,
    );
    expect(state().entries[id]?.baseline).toBe("first");
    expect(state().entries[id]?.content).toBe("second");
    expect(state().isDirty(id)).toBe(true);
  });

  it("ignores a late read after closing and reopening the same path", async () => {
    const read = deferred<{ content: string; size: number }>();
    vi.mocked(api.sftpReadText).mockReturnValueOnce(read.promise);
    const old = state().open(id, "s1", "/a.txt");
    state().discard(id);
    await state().open(id, "s1", "/a.txt");
    state().change(id, "new draft");
    read.resolve({ content: "stale", size: 5 });
    await old;
    expect(state().entries[id]?.content).toBe("new draft");
  });

  it("ignores a late save after closing and reopening", async () => {
    await state().open(id, "s1", "/a.txt");
    state().change(id, "old draft");
    const write = deferred<void>();
    vi.mocked(api.sftpWriteText).mockReturnValue(write.promise);
    const old = state().save(id);
    state().discard(id);
    await state().open(id, "s1", "/a.txt");
    state().change(id, "new draft");
    write.resolve();
    expect(await old).toBe(false);
    expect(state().entries[id]?.baseline).toBe("original");
    expect(state().entries[id]?.content).toBe("new draft");
  });
});
