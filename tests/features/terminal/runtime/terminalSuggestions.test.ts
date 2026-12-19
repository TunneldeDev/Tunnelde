import { Terminal } from "@xterm/xterm";
import { afterEach, expect, it, vi } from "vitest";
import {
  bindTerminalSuggestions,
  type CommandSuggestion,
} from "@/features/terminal/runtime/terminalSuggestions";

const dispose: (() => void)[] = [];
afterEach(() => dispose.splice(0).forEach((release) => release()));

const tab = (init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key: "Tab", cancelable: true, ...init });

// Use the distributed parser, including its alternate buffer and cursor modes.
// Supply only the browser keyboard event that precedes xterm's input stream.
async function shell(prompt = "$ ") {
  const terminal = new Terminal({ allowProposedApi: true, vtExtensions: { kittyKeyboard: true } });
  let keyDown!: Parameters<Terminal["onKey"]>[0];
  Object.defineProperty(terminal, "onKey", {
    value: (listener: typeof keyDown) => {
      keyDown = listener;
      return { dispose: vi.fn() };
    },
  });
  const element = document.createElement("div");
  let preview: CommandSuggestion | null = null;
  const binding = bindTerminalSuggestions(
    terminal,
    element,
    () => true,
    (next) => {
      preview = next;
    },
  );
  const sent: string[] = [];
  terminal.onData((data) => sent.push(data));
  dispose.push(() => {
    binding.dispose();
    terminal.dispose();
  });
  function key(value: string, init: KeyboardEventInit = {}) {
    keyDown({ key: value, domEvent: new KeyboardEvent("keydown", init) });
    terminal.input(value);
  }
  const type = (text: string) => {
    for (const character of text) key(character);
  };
  const output = (text: string) =>
    new Promise<void>((resolve) => {
      const listener = terminal.onWriteParsed(() => {
        listener.dispose();
        resolve();
      });
      terminal.write(text);
    });
  await output(prompt);
  return {
    terminal,
    element,
    sent,
    key,
    type,
    output,
    setHistory: binding.setHistory,
    preview: () => preview,
    accept: (event = tab(), visible = preview) => binding.accept(event, visible),
  };
}

it("offers both git ch subcommands and completes only the current first match", async () => {
  const s = await shell();
  s.type("git ch");
  await s.output("git ch");
  const before = s.preview();
  expect(before?.candidates).toEqual(["git checkout", "git cherry-pick"]);
  expect(before?.suffix).toBe("eckout");
  s.type("er");
  expect(s.accept()).toBe(false);
  await s.output("er");
  expect(s.preview()?.candidates).toEqual(["git cherry-pick"]);
  expect(s.accept(tab(), before)).toBe(false);
  expect(s.accept()).toBe(true);
  expect(s.sent.join("")).toBe("git cherry-pick");
});

it("bounds and deduplicates matches without crowding out built-in subcommands", async () => {
  const s = await shell();
  const recent = Array.from({ length: 20 }, (_, index) => "git checkout branch-" + index);
  s.setHistory(["git cherry-pick", ...recent]);
  s.type("git ch");
  await s.output("git ch");
  const matches = s.preview()!.candidates;
  expect(matches).toHaveLength(8);
  expect(new Set(matches).size).toBe(8);
  expect(matches.slice(0, 2)).toEqual(["git cherry-pick", "git checkout branch-0"]);
  expect(matches).toContain("git checkout");
  expect(s.accept()).toBe(true);
  expect(s.sent.join("")).toBe("git cherry-pick");
});

it("selects subcommands with arrows and inserts the selected suffix only on Tab", async () => {
  const s = await shell();
  s.type("git ch");
  await s.output("git ch");
  const before = s.preview();
  const down = tab({ key: "ArrowDown" });
  expect(s.accept(down)).toBe(true);
  expect(down.defaultPrevented).toBe(true);
  expect(s.preview()?.command).toBe("git cherry-pick");
  expect(s.sent.join("")).toBe("git ch");
  expect(s.accept(tab(), before)).toBe(false);
  await s.output("\x1b[0m");
  expect(s.preview()?.command).toBe("git cherry-pick");
  expect(s.accept()).toBe(true);
  expect(s.sent.join("")).toBe("git cherry-pick");
});

it("wraps candidate selection and dismisses with Escape before returning keys to the shell", async () => {
  const s = await shell();
  s.type("git ch");
  await s.output("git ch");
  expect(s.accept(tab({ key: "ArrowUp" }))).toBe(true);
  expect(s.preview()?.command).toBe("git cherry-pick");
  expect(s.accept(tab({ key: "ArrowDown" }))).toBe(true);
  expect(s.preview()?.command).toBe("git checkout");
  expect(s.accept(tab({ key: "Escape" }))).toBe(true);
  expect(s.preview()).toBeNull();
  expect(s.accept(tab({ key: "ArrowUp" }))).toBe(false);
  expect(s.sent.join("")).toBe("git ch");
});

it("rechecks the rendered suggestion after history invalidation", async () => {
  const s = await shell();
  s.type("git ch");
  await s.output("git ch");
  const before = s.preview();
  s.setHistory(["git checkout feature-1"]);
  expect(s.accept(tab(), before)).toBe(false);
  expect(s.preview()?.suffix).toBe("eckout feature-1");
  s.setHistory([]);
  expect(s.preview()?.command).toBe("git checkout");
  expect(s.accept()).toBe(true);
  expect(s.sent.join("")).toBe("git checkout");
});

it("inserts only the echoed history completion and leaves submission to the user", async () => {
  const s = await shell();
  s.setHistory(["deploy-tool --env qa"]);
  s.type("deploy-t");
  await s.output("deploy");
  expect(s.accept()).toBe(false);
  await s.output("-t");
  expect(s.preview()?.suffix).toBe("ool --env qa");
  expect(s.accept()).toBe(true);
  expect(s.sent.join("")).toBe("deploy-tool --env qa");
});

it.each(["g", "git", "git "])("retains shell Tab at %j", async (input) => {
  const s = await shell();
  s.setHistory(["git checkout next"]);
  s.type(input);
  await s.output(input);
  expect(s.preview()).toBeNull();
  expect(s.accept()).toBe(false);
});

it.each(["user@Mac ~ % ", "user@host:~/path$ ", "[root@host ~]# ", "$ ", "PS D:\\Work> "])(
  "waits for complete echo at %s and sends only the visible suffix, once",
  async (prompt) => {
    const s = await shell(prompt);
    s.type("git st");
    expect(s.accept()).toBe(false);
    await s.output("git ");
    expect(s.preview()).toBeNull();
    await s.output("st");
    expect(s.preview()).toMatchObject({ command: "git status", suffix: "atus" });
    expect(s.accept(tab(), null)).toBe(false);
    const event = tab();
    expect(s.accept(event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(s.accept()).toBe(false);
    expect(s.sent.join("")).toBe("git status");
  },
);

it.each([
  "Password: ",
  "[sudo] password for admin: ",
  "OTP: ",
  "> ",
  "$  ",
  "$ echo ",
  "$ sudo ",
  "$ git status ",
  "$ cmd | ",
])("keeps Tab with the shell after %s", async (prompt) => {
  const s = await shell(prompt);
  s.type("gi");
  await s.output("gi");
  expect(s.preview()).toBeNull();
  expect(s.accept()).toBe(false);
});

it("excludes concealed input, unrecognized prefixes, pasted and unsolicited output", async () => {
  const s = await shell();
  await s.output("gi");
  expect(s.preview()).toBeNull();
  await s.output("\r\n$ ");
  s.terminal.input("gi");
  await s.output("gi");
  expect(s.preview()).toBeNull();
  for (const [typed, echoed] of [
    ["gi", "\x1b[8mgi\x1b[0m"],
    ["unknown", "unknown"],
    ["gi", "**"],
    ["git", "git"],
  ] as const) {
    await s.output("\r\n$ ");
    s.type(typed);
    await s.output(echoed);
    expect(s.preview()).toBeNull();
    expect(s.accept()).toBe(false);
  }
});

it("recomputes at the end after backspace and drops stale matches on cursor movement", async () => {
  const s = await shell();
  s.type("git");
  await s.output("git");
  s.key("\x7f");
  await s.output("\b \b");
  expect(s.preview()?.command).toBe("git");
  s.key("\x1b[D");
  expect(s.preview()).toBeNull();
  await s.output("\b");
  s.key("i");
  await s.output("ii\b");
  expect(s.accept()).toBe(false);
  expect(s.sent.join("")).toBe("git\x7f\x1b[Di");
});

it.each(["\x1b[D", "\x1b[A", "\x1b[3~", "\x01", "\x03", "\x15", "\r", "\x1b", "\t"])(
  "invalidates immediately on shell editing or submission (%j), before redraw",
  async (edit) => {
    const s = await shell();
    s.type("gi");
    await s.output("gi");
    expect(s.preview()?.command).toBe("git");
    s.key(edit);
    expect(s.accept()).toBe(false);
    await s.output("\r$ gi");
    expect(s.preview()).toBeNull();
  },
);

it.each(["\x1b[?1049h", "\x1b[?1000h", "\x1b[>1u", "\x1b[?25l", "\b", "t", "\r\nPassword: "])(
  "discards a visible suggestion when output changes the mode or line (%j)",
  async (change) => {
    const s = await shell();
    s.type("gi");
    await s.output("gi");
    expect(s.preview()?.command).toBe("git");
    await s.output(change);
    expect(s.preview()).toBeNull();
    expect(s.accept()).toBe(false);
  },
);

it("ignores modified Tab, releases, IME and alternate-screen prompt lookalikes", async () => {
  const s = await shell();
  s.type("gi");
  await s.output("gi");
  expect(s.preview()?.command).toBe("git");
  for (const event of [
    tab({ shiftKey: true }),
    tab({ ctrlKey: true }),
    tab({ altKey: true }),
    tab({ metaKey: true }),
    tab({ repeat: true }),
    tab({ isComposing: true }),
    tab({ keyCode: 229 }),
    new KeyboardEvent("keyup", { key: "Tab" }),
  ]) {
    expect(s.accept(event)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  }
  s.element.dispatchEvent(new CompositionEvent("compositionstart"));
  expect(s.accept()).toBe(false);
  s.element.dispatchEvent(new CompositionEvent("compositionend"));
  await s.output("\x1b[?1049h\r$ ");
  s.type("gi");
  await s.output("gi");
  expect(s.preview()).toBeNull();
  await s.output("\x1b[?1049l");
  expect(s.accept()).toBe(false);
  expect(s.sent.join("")).toBe("gigi");
});
