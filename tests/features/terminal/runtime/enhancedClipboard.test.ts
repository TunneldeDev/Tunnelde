import { afterEach, describe, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import { bindTerminalPaste, pasteArguments } from "@/features/terminal/runtime/enhancedClipboard";
import type { TerminalViewServices } from "@/features/terminal/runtime/terminalViewServices";
import type { TerminalPaste } from "@/lib/api/types";
import { toast, useToasts } from "@/store/ui/toasts";

vi.mock(import("@/store/ui/toasts"), async (original) => ({
  ...(await original()),
  toast: vi.fn(),
}));

const cleanup: (() => void)[] = [];

function fixture() {
  const element = document.createElement("div");
  const terminal = { paste: vi.fn(), focus: vi.fn(), modes: { bracketedPasteMode: false } };
  const state = { live: true, active: true, enabled: true, dialog: false };
  let resolve!: (result: TerminalPaste) => void, reject!: (reason: Error) => void;
  const promise = new Promise<TerminalPaste>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  const pending = { promise, resolve, reject };
  const io = {
    clipboardPasteTerminal: vi.fn().mockReturnValue(pending.promise),
    clipboardReadText: vi.fn().mockResolvedValue("plain\ntext"),
  };
  const services = {
    native: true,
    settings: { read: () => ({ terminalEnhancedClipboard: state.enabled }) },
    io,
    copy: vi.fn(),
    dialogOpen: () => state.dialog,
  };
  const binding = bindTerminalPaste({
    element,
    terminal,
    sessionId: "s1",
    t: ((key: string) => key) as TFunction,
    services: () => services as unknown as TerminalViewServices,
    live: () => state.live,
    active: () => state.active,
  });
  cleanup.push(binding.dispose);
  return { element, terminal, state, pending, io, services, binding };
}

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("enhanced terminal clipboard", () => {
  it("formats paths for agents and quotes POSIX metacharacters as a single argument", () => {
    expect(pasteArguments(["/tmp/123/clipboard.png", "/home/it's me/$(pwd).txt"])).toEqual([
      "/tmp/123/clipboard.png",
      "'/home/it'\"'\"'s me/$(pwd).txt'",
    ]);
    for (const paths of [[], ["relative"], ["/tmp/\ncmd"], ["/tmp/\x1b[201~"]]) {
      expect(() => pasteArguments(paths)).toThrow();
    }
  });

  it("waits for one completion and inserts one path list with no Enter", async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.binding.paste();
    f.binding.paste();
    expect(f.io.clipboardPasteTerminal).toHaveBeenCalledExactlyOnceWith("s1");
    expect(f.terminal.paste).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(useToasts.getState().items.map((item) => item.message)).toEqual([
      "terminal.enhancedClipboardUploading",
    ]);
    f.pending.resolve({ kind: "files", value: ["/tmp/a.png", "/tmp/another file"] });
    await f.pending.promise;
    expect(f.terminal.paste).toHaveBeenCalledExactlyOnceWith("/tmp/a.png '/tmp/another file'");
    expect(f.terminal.focus).toHaveBeenCalledOnce();
    expect(useToasts.getState().items.map((item) => item.message)).toEqual([
      "terminal.enhancedClipboardUploaded",
    ]);
    vi.advanceTimersByTime(5000);
    expect(useToasts.getState().items).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("replaces its own upload notice and preserves notices from other terminals", async () => {
    const first = fixture();
    const second = fixture();
    for (const f of [first, second, first]) {
      f.binding.paste();
      f.pending.resolve({ kind: "files", value: ["/tmp/a.png"] });
      await f.pending.promise;
    }
    expect(useToasts.getState().items).toHaveLength(2);
    first.binding.dispose();
    expect(useToasts.getState().items).toHaveLength(1);
    second.binding.dispose();
    expect(useToasts.getState().items).toHaveLength(0);
  });

  it("gives a bracketed-paste agent one path per event without changing shell arguments", async () => {
    const f = fixture();
    f.terminal.modes.bracketedPasteMode = true;
    f.binding.paste();
    const paths = ["/tmp/a.png", "/team's files/item.txt", "/tmp/二号.png"];
    f.pending.resolve({ kind: "files", value: paths });
    await f.pending.promise;
    const events = f.terminal.paste.mock.calls.map(([text]) => text);
    expect(events).toEqual(["/tmp/a.png ", "'/team'\"'\"'s files/item.txt' ", "'/tmp/二号.png'"]);
    expect(events.join("")).toBe(pasteArguments(paths).join(" "));
    expect(f.terminal.focus).toHaveBeenCalledOnce();
  });

  it("validates the entire batch before emitting the first bracketed paste", async () => {
    const f = fixture();
    f.terminal.modes.bracketedPasteMode = true;
    f.binding.paste();
    f.pending.resolve({ kind: "files", value: ["/tmp/a.png", "/tmp/b\x1b[201~\r"] });
    await f.pending.promise;
    expect(f.terminal.paste).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("terminal.enhancedClipboardUploadFailed", "error");
  });

  it.each(["limit", "unsupported", "unavailable", "failed"] as const)(
    "does not paste binary data or local paths on %s",
    async (kind) => {
      const f = fixture();
      f.binding.paste();
      if (kind === "failed") f.pending.reject(new Error("transfer cancelled"));
      else f.pending.resolve({ kind });
      await f.pending.promise.catch(() => undefined);
      expect(f.terminal.paste).not.toHaveBeenCalled();
      expect(f.io.clipboardReadText).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith(expect.any(String), "error");
    },
  );

  it.each(["input", "tab", "close", "dispose", "disabled", "dialog", "blur", "focus"] as const)(
    "does not paste after %s or steal focus",
    async (change) => {
      const f = fixture();
      f.binding.paste();
      if (change === "input") f.binding.invalidate();
      if (change === "tab") f.state.active = false;
      if (change === "close") f.state.live = false;
      if (change === "dispose") f.binding.dispose();
      if (change === "disabled") f.state.enabled = false;
      if (change === "dialog") f.state.dialog = true;
      if (change === "blur") window.dispatchEvent(new Event("blur"));
      if (change === "focus")
        document.body.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      f.pending.resolve({ kind: "files", value: ["/tmp/p.png"] });
      await f.pending.promise;
      expect(f.terminal.focus).not.toHaveBeenCalled();
      expect(f.terminal.paste).not.toHaveBeenCalled();
      if (change === "input") {
        const action = vi.mocked(toast).mock.calls[0]?.[2];
        expect(f.services.copy).not.toHaveBeenCalled();
        action?.onClick();
        expect(f.services.copy).toHaveBeenCalledWith("/tmp/p.png");
      }
    },
  );

  it("does not read the OS clipboard for a synthetic paste or an inactive view", () => {
    const f = fixture();
    const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
      clipboardData: { files: [{}] },
    });
    f.element.dispatchEvent(event);
    f.state.active = false;
    f.binding.paste();
    expect(f.io.clipboardPasteTerminal).not.toHaveBeenCalled();
  });

  it("admits a newer text paste while a file is in flight and suppresses the late path", async () => {
    const f = fixture();
    f.binding.paste();
    await Promise.resolve();
    f.io.clipboardPasteTerminal.mockResolvedValueOnce({ kind: "text", value: "new input" });
    f.binding.paste();
    await Promise.resolve();
    f.pending.resolve({ kind: "files", value: ["/tmp/late.png"] });
    await f.pending.promise;
    expect(f.terminal.paste).toHaveBeenCalledExactlyOnceWith("new input");
    expect(toast).toHaveBeenCalledWith(
      "terminal.enhancedClipboardSkipped",
      "info",
      expect.any(Object),
    );
  });

  it.each(["changed", "cancelled", "busy"] as const)(
    "does not paste or retry a %s attachment",
    async (kind) => {
      const f = fixture();
      f.binding.paste();
      f.pending.resolve({ kind });
      await f.pending.promise;
      expect(f.terminal.paste).not.toHaveBeenCalled();
      expect(f.io.clipboardReadText).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledOnce();
    },
  );

  it("offers only the completed paths for an interrupted batch, without pasting them", async () => {
    const f = fixture();
    f.binding.paste();
    f.pending.resolve({ kind: "partial", value: ["/tmp/first.txt", "/tmp/second file.txt"] });
    await f.pending.promise;
    expect(f.terminal.paste).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(
      "terminal.enhancedClipboardPartial",
      "error",
      expect.any(Object),
    );
    vi.mocked(toast).mock.calls[0]?.[2]?.onClick();
    expect(f.services.copy).toHaveBeenCalledWith("/tmp/first.txt '/tmp/second file.txt'");
  });

  it("clears notice timers immediately if the terminal is disposed during an upload", async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.binding.paste();
    expect(vi.getTimerCount()).toBe(1);
    f.binding.dispose();
    expect(vi.getTimerCount()).toBe(0);
    f.pending.resolve({ kind: "files", value: ["/tmp/image.png"] });
    await f.pending.promise;
    expect(toast).not.toHaveBeenCalled();
  });

  it("keeps ordinary text on xterm with attachments enabled or disabled", async () => {
    const f = fixture();
    f.binding.paste();
    f.pending.resolve({ kind: "text", value: "echo ok\n" });
    await f.pending.promise;
    expect(f.terminal.paste).toHaveBeenCalledExactlyOnceWith("echo ok\n");
    f.state.enabled = false;
    f.binding.paste();
    await Promise.resolve();
    expect(f.io.clipboardPasteTerminal).toHaveBeenCalledOnce();
    expect(f.io.clipboardReadText).toHaveBeenCalledOnce();
    expect(f.terminal.paste).toHaveBeenLastCalledWith("plain\ntext");
  });
});
