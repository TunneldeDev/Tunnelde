import {
  encodeTerminalCheckpoint,
  decodeTerminalCheckpoint,
} from "@/features/terminal/runtime/terminalCheckpointCodec";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import type { ITerminalAddon, Terminal as Xterm } from "@xterm/xterm";
import type * as XtermModule from "@xterm/xterm";
import { createTerminalOutputDecoder } from "@/features/terminal/runtime/terminalOutput";
import {
  captureTerminalState,
  restoreTerminalState,
} from "@/features/terminal/runtime/terminalState";
import type * as SerializeModule from "@xterm/addon-serialize";

const require = createRequire(import.meta.url);
// The buffer/parser can run without a DOM; isolate its browser rendering helpers
// so jsdom never needs to emulate a canvas just to test character cells.
const xtermModule = { exports: {} as typeof XtermModule };
runInNewContext(readFileSync(require.resolve("@xterm/xterm"), "utf8"), {
  exports: xtermModule.exports,
  module: xtermModule,
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  queueMicrotask,
  performance,
  process,
  structuredClone,
});
const { Terminal } = xtermModule.exports;
const serializeModule = { exports: {} as typeof SerializeModule };
runInNewContext(readFileSync(require.resolve("@xterm/addon-serialize"), "utf8"), {
  exports: serializeModule.exports,
  module: serializeModule,
});

// Use the browser path of the actual distributed addon. Its Node Buffer decoder
// ignores byteOffset in its Unicode trie; Tauri's webview has atob and no Buffer.
const browserModule = { exports: {} as { UnicodeGraphemesAddon: new () => ITerminalAddon } };
runInNewContext(readFileSync(require.resolve("@xterm/addon-unicode-graphemes"), "utf8"), {
  exports: browserModule.exports,
  module: browserModule,
  atob,
});

describe("terminal window recreation", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const visible = (terminal: Xterm) => {
    const buffer = terminal.buffer.active;
    return Array.from({ length: buffer.length }, (_, row) => {
      const line = buffer.getLine(row)!;
      return Array.from({ length: terminal.cols }, (_, column) => {
        const cell = line.getCell(column)!;
        return [
          cell.getChars(),
          cell.getWidth(),
          cell.getFgColor(),
          cell.getBgColor(),
          cell.isBold(),
        ];
      });
    });
  };

  async function roundtrip(
    terminal: Xterm,
    decode: ReturnType<typeof createTerminalOutputDecoder>,
  ) {
    const addon = new serializeModule.exports.SerializeAddon();
    terminal.loadAddon(addon);
    // Exercise the actual native JSON boundary, not an in-memory state copy.
    const snapshot = decodeTerminalCheckpoint(
      JSON.parse(
        JSON.stringify(
          encodeTerminalCheckpoint({
            sequence: 7,
            cols: terminal.cols,
            rows: terminal.rows,
            viewportY: terminal.buffer.active.viewportY,
            data: addon.serialize(),
            decoder: decode.checkpoint(),
            state: captureTerminalState(terminal),
            input: { text: "", escape: 0 },
          }),
        ),
      ),
    );
    const { decoder: parser, state, data } = snapshot;
    const restored = createTerminal();
    await write(restored, data);
    restoreTerminalState(restored, state);
    if (parser.control) await write(restored, parser.control);
    return { terminal: restored, decode: createTerminalOutputDecoder(parser) };
  }

  it("restores colored Unicode scrollback and continues across every UTF-8/ANSI split", async () => {
    const source = "shell\r\n\x1b[31m中文 👩‍💻\x1b[0m\r\n\x1b[38;2;12;34;56mnext\x1b[0m";
    const all = bytes(source);
    for (let split = 0; split <= all.length; split++) {
      const original = createTerminal();
      let restored: Xterm | undefined;
      const decode = createTerminalOutputDecoder();
      try {
        await write(original, decode(all.subarray(0, split)));
        const next = await roundtrip(original, decode);
        restored = next.terminal;
        await write(original, decode(all.subarray(split)));
        await write(restored, next.decode(all.subarray(split)));
        expect(visible(restored), `split ${split}`).toEqual(visible(original));
        expect(restored.buffer.active.cursorX).toBe(original.buffer.active.cursorX);
        expect(restored.buffer.active.cursorY).toBe(original.buffer.active.cursorY);
      } finally {
        original.dispose();
        restored?.dispose();
      }
    }
  });

  it("keeps alternate screen, scroll margins, saved cursor, DEC character sets and mouse/paste modes", async () => {
    const original = createTerminal();
    let restored: Xterm | undefined;
    const decode = createTerminalOutputDecoder();
    try {
      await write(
        original,
        decode(
          bytes(
            "shell prompt\r\n\x1b[?1049h\x1b[2J\x1b[2;10r\x1b[?6h\x1b[?25l\x1b[?1002h\x1b[?1006h\x1b[?2004h\x1b[3;5H\x1b[32m\x1b7\x1b(0lqqk\x1b[5;2H",
          ),
        ),
      );
      const next = await roundtrip(original, decode);
      restored = next.terminal;
      expect(visible(restored)).toEqual(visible(original));
      expect(restored.modes).toEqual(original.modes);
      const more = "\x1b8x\r\nxx\x1b(B\x1b[10;1Hlast\r\nscroll";
      await write(original, decode(bytes(more)));
      await write(restored, next.decode(bytes(more)));
      expect(visible(restored)).toEqual(visible(original));
      await write(original, "\x1b[?1049l");
      await write(restored, "\x1b[?1049l");
      expect(visible(restored)).toEqual(visible(original));
      expect(restored.buffer.active.cursorX).toBe(original.buffer.active.cursorX);
      expect(restored.buffer.active.cursorY).toBe(original.buffer.active.cursorY);
    } finally {
      original.dispose();
      restored?.dispose();
    }
  });

  it("preserves split OSC strings and rejects an oversized unfinished control without dropping it", () => {
    const decode = createTerminalOutputDecoder();
    decode(bytes("\x1b]0;window title\x1b"));
    expect(decode.checkpoint().control).toBe("\x1b]0;window title\x1b");
    const resumed = createTerminalOutputDecoder(decode.checkpoint());
    resumed(bytes("\\text"));
    expect(resumed.checkpoint().control).toBe("");
    resumed(bytes("\x1b]0;" + "x".repeat(65537)));
    expect(() => resumed.checkpoint()).toThrow("terminal.checkpointBusy");
    resumed(bytes("\x07"));
    expect(resumed.checkpoint().control).toBe("");
  });

  it.each([
    [0xf0, 0x80],
    [0xed, 0xa0],
    [0xe0, 0x80],
    [0xf4, 0x90],
  ])("does not replay an already rejected UTF-8 prefix %j", (...prefix: number[]) => {
    const decode = createTerminalOutputDecoder();
    decode(new Uint8Array(prefix));
    expect(decode.checkpoint().utf8).toEqual([]);
  });
});

function createTerminal(modern = true) {
  const terminal = new Terminal({
    allowProposedApi: true,
    cols: 80,
    rows: 12,
    vtExtensions: { kittyKeyboard: true },
  });
  if (modern) terminal.loadAddon(new browserModule.exports.UnicodeGraphemesAddon());
  return terminal;
}

describe("enhanced keyboard negotiation", () => {
  it("uses the distributed keyboard engine for modified keys, repeats, releases and legacy fallback", async () => {
    const terminal = createTerminal();
    const service = (
      terminal as unknown as {
        _core: {
          _keyboardService: {
            evaluateKeyDown(event: KeyboardEvent): { key?: string };
            evaluateKeyUp(event: KeyboardEvent): { key?: string } | undefined;
          };
        };
      }
    )._core._keyboardService;
    const enter = (modifiers: KeyboardEventInit = {}) =>
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        ...modifiers,
      });
    try {
      expect(service.evaluateKeyDown(enter({ shiftKey: true })).key).toBe("\r");
      await write(terminal, "\x1b[>7u");
      for (const [modifiers, expected] of [
        [{ shiftKey: true }, "\x1b[13;2u"],
        [{ altKey: true }, "\x1b[13;3u"],
        [{ ctrlKey: true }, "\x1b[13;5u"],
        [{ metaKey: true }, "\x1b[13;9u"],
        [{ shiftKey: true, ctrlKey: true }, "\x1b[13;6u"],
        [{ shiftKey: true, repeat: true }, "\x1b[13;2:2u"],
      ] as const)
        expect(service.evaluateKeyDown(enter(modifiers)).key).toBe(expected);
      // Enter releases are only requested together with the report-all flag.
      expect(service.evaluateKeyUp(enter({ shiftKey: true }))?.key).toBeUndefined();
      await write(terminal, "\x1b[>15u");
      expect(
        service.evaluateKeyUp(
          new KeyboardEvent("keyup", {
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            shiftKey: true,
          }),
        )?.key,
      ).toBe("\x1b[13;2:3u");
      await write(terminal, "\x1b[<u");
      expect(
        service.evaluateKeyDown(
          new KeyboardEvent("keydown", { key: "i", code: "KeyI", keyCode: 73, ctrlKey: true }),
        ).key,
      ).toBe("\x1b[105;5u");
      expect(
        service.evaluateKeyDown(
          new KeyboardEvent("keydown", { key: "Tab", code: "Tab", keyCode: 9 }),
        ).key,
      ).toBe("\t");
      await write(terminal, "\x1b[<u");
      expect(service.evaluateKeyDown(enter({ shiftKey: true })).key).toBe("\r");
      expect(service.evaluateKeyUp(enter({ shiftKey: true }))).toBeUndefined();
    } finally {
      terminal.dispose();
    }
  });

  it("negotiates and restores independent normal/alternate keyboard stacks without aliasing", async () => {
    const original = createTerminal();
    const restored = createTerminal();
    const output: string[] = [];
    original.onData((value) => output.push(value));
    restored.onData((value) => output.push(value));
    try {
      await write(original, "\x1b[>1u\x1b[?u\x1b[?1049h\x1b[>7u\x1b[?u");
      expect(output).toEqual(["\x1b[?1u", "\x1b[?7u"]);
      const state = captureTerminalState(original);
      await write(original, "\x1b[=3u");
      expect(state.kittyKeyboard?.flags).toBe(7);
      await write(restored, "\x1b[?1049h");
      restoreTerminalState(restored, state);
      await write(restored, "\x1b[?u\x1b[<u\x1b[?u\x1b[?1049l\x1b[?u");
      expect(output.slice(2)).toEqual(["\x1b[?7u", "\x1b[?0u", "\x1b[?1u"]);
      expect(state.kittyKeyboard?.flags).toBe(7);
      expect(state.kittyKeyboard?.altStack).toHaveLength(1);
      await write(restored, "\x1bc\x1b[?u");
      expect(output.at(-1)).toBe("\x1b[?0u");
    } finally {
      original.dispose();
      restored.dispose();
    }
  });
});

function write(terminal: Xterm, data: string | Uint8Array) {
  return new Promise<void>((resolve) => terminal.write(data, resolve));
}

describe("terminal Unicode cell layout", () => {
  it("keeps mixed Chinese, circled numbers and emoji borders in the same column", async () => {
    const terminal = createTerminal();
    const sample = [
      "┌────────────────────────┐",
      "│ plain ASCII            │",
      "│ 中文  ①  \x1b[31m❌\x1b[0m ✅ 👩‍💻      │",
      "│ 👨‍👩‍👧‍👦 🇨🇳 👍🏽 ❤️ 1️⃣         │",
      "└────────────────────────┘",
    ].join("\r\n");
    try {
      await write(terminal, sample);
      for (let row = 0; row < 5; row++) {
        const line = terminal.buffer.active.getLine(row)!;
        expect(line.getCell(25)?.getChars()).toBe(["┐", "│", "│", "│", "┘"][row]);
        expect(line.getCell(26)?.getChars()).toBe("");
      }
      const legacy = createTerminal(false);
      try {
        await write(legacy, sample);
        expect(legacy.buffer.active.getLine(2)?.getCell(25)?.getChars()).not.toBe("│");
      } finally {
        legacy.dispose();
      }
    } finally {
      terminal.dispose();
    }
  });

  it.each([
    ["中文", 4],
    ["①②③④", 4],
    ["❌", 2],
    ["✅", 2],
    ["🚀", 2],
    ["👩‍💻", 2],
    ["👨‍👩‍👧‍👦", 2],
    ["🇨🇳", 2],
    ["👍🏽", 2],
    ["❤️", 2],
    ["1️⃣", 2],
    ["e\u0301", 1],
  ])("measures %s as %i columns", async (sample, width) => {
    const terminal = createTerminal();
    try {
      await write(terminal, sample);
      expect(terminal.buffer.active.cursorX).toBe(width);
      expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe(sample);
      if (width <= 2)
        expect(terminal.buffer.active.getLine(0)?.getCell(0)?.getChars()).toBe(sample);
    } finally {
      terminal.dispose();
    }
  });

  it("preserves graphemes and cell positions when SSH splits every UTF-8 byte", async () => {
    const terminal = createTerminal();
    const sample = "│👩‍💻🇨🇳e\u0301❌│";
    const decode = createTerminalOutputDecoder();
    try {
      for (const byte of new TextEncoder().encode(sample)) {
        const text = decode(Uint8Array.of(byte));
        if (text) await write(terminal, text);
      }
      const line = terminal.buffer.active.getLine(0)!;
      expect(terminal.buffer.active.cursorX).toBe(9);
      expect(line.translateToString(true)).toBe(sample);
      expect(line.getCell(1)?.getChars()).toBe("👩‍💻");
      expect(line.getCell(3)?.getChars()).toBe("🇨🇳");
      expect(line.getCell(5)?.getChars()).toBe("e\u0301");
      expect(line.getCell(6)?.getChars()).toBe("❌");
      expect(line.getCell(8)?.getChars()).toBe("│");
    } finally {
      terminal.dispose();
    }
  });
});
