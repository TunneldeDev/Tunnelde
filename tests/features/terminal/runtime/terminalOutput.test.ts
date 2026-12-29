import { describe, expect, it } from "vitest";
import { createTerminalOutputDecoder } from "@/features/terminal/runtime/terminalOutput";

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text);

describe("terminal output checkpoints", () => {
  it("retains only the last unfinished sequence after plain text, styles and a cancelled CSI", () => {
    const decode = createTerminalOutputDecoder();
    const log = "进度 👩‍💻\t42%\r\n".repeat(4096);
    const first = log + "\x1b[31merror\x1b[m" + log + "\x1b[38;2;";
    expect(decode(bytes(first))).toBe(first);
    expect(decode.checkpoint()).toEqual({ utf8: [], control: "\x1b[38;2;" });

    const restored = createTerminalOutputDecoder(decode.checkpoint());
    const second = "12;34\x18" + log + "\x1b[0m\x1b]0;标题👋";
    expect(restored(bytes(second))).toBe(second);
    expect(restored.checkpoint().control).toBe("\x1b]0;标题👋");
    restored(bytes(" continued\x07" + log));
    expect(restored.checkpoint().control).toBe("");
  });

  it.each(["\x90", "\x98", "\x9d", "\x9e", "\x9f"])(
    "tracks C1 string %j across a split Unicode character and a split terminator",
    (introducer) => {
      const decode = createTerminalOutputDecoder();
      const emoji = bytes("🚀");
      const first = "text\x1b[0m\r\n" + introducer + "中";
      expect(decode(new Uint8Array([...bytes(first), ...emoji.slice(0, 2)]))).toBe(first);
      expect(decode.checkpoint()).toEqual({ utf8: [0xf0, 0x9f], control: introducer + "中" });
      const restored = createTerminalOutputDecoder(decode.checkpoint());
      expect(restored(new Uint8Array([...emoji.slice(2), 0x1b]))).toBe("🚀\x1b");
      expect(restored.checkpoint().control).toBe(introducer + "中🚀\x1b");
      restored(bytes("\\plain\x9b31mred\x9b"));
      expect(restored.checkpoint().control).toBe("\x9b");
      restored(bytes("0m"));
      expect(restored.checkpoint().control).toBe("");
    },
  );

  it("bounds unfinished text across packets and recovers after termination in the same packet", () => {
    const decode = createTerminalOutputDecoder();
    const full = "\x1bP" + "x".repeat(64 * 1024 - 2);
    decode(bytes("prefix" + full));
    expect(decode.checkpoint().control).toBe(full);
    decode(bytes("y"));
    expect(() => decode.checkpoint()).toThrow("terminal.checkpointBusy");
    decode(bytes("\x9cfinished\x1b[2Jnext\x1b["));
    expect(decode.checkpoint().control).toBe("\x1b[");
  });
});
