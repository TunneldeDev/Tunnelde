import { Terminal } from "@xterm/xterm";
import { afterEach, expect, it, vi } from "vitest";
import {
  bindTerminalSuggestions,
  type CommandSuggestion,
} from "@/features/terminal/runtime/terminalSuggestions";
import { bindTerminalKeys } from "@/features/terminal/runtime/terminalKeyBindings";
import type { TerminalViewServices } from "@/features/terminal/runtime/terminalViewServices";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";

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

it("deduplicates historical tails into the next token and retains built-in subcommands", async () => {
  const s = await shell();
  const recent = Array.from({ length: 20 }, (_, index) => "git checkout branch-" + index);
  s.setHistory(["git cherry-pick", ...recent]);
  s.type("git ch");
  await s.output("git ch");
  const matches = s.preview()!.candidates;
  expect(matches).toEqual(["git cherry-pick", "git checkout"]);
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

it("routes arrows, held arrows and Escape through the real terminal key entry point", async () => {
  const s = await shell();
  let route!: (event: KeyboardEvent) => boolean;
  vi.spyOn(s.terminal, "attachCustomKeyEventHandler").mockImplementation((handler) => {
    route = handler;
  });
  const stop = bindTerminalKeys({
    instance: s.terminal,
    element: s.element,
    serviceRef: {
      current: {
        settings: { read: () => DEFAULT_SETTINGS },
        dialogOpen: () => false,
        isolatedShortcuts: true,
      } as unknown as TerminalViewServices,
    },
    checkpointingRef: { current: false },
    copy: vi.fn(),
    paste: vi.fn(),
    acceptSuggestion: (event) => s.accept(event),
    isDisposed: () => false,
    isEnded: () => false,
  });
  dispose.push(stop);
  s.type("git ch");
  await s.output("git ch");
  for (const [key, repeat, selected] of [
    ["ArrowDown", false, "git cherry-pick"],
    ["ArrowDown", true, "git checkout"],
    ["ArrowUp", false, "git cherry-pick"],
  ] as const) {
    expect(route(tab({ key, repeat }))).toBe(false);
    expect(s.preview()?.command).toBe(selected);
  }
  expect(s.sent.join("")).toBe("git ch");
  expect(route(tab({ key: "Escape" }))).toBe(false);
  expect(s.preview()).toBeNull();
  expect(route(tab({ key: "ArrowUp" }))).toBe(true);
});

it("keeps rapid arrow repeats in the candidate list before React commits the selection", async () => {
  const s = await shell();
  s.type("git ch");
  await s.output("git ch");
  const visible = s.preview();
  expect(s.accept(tab({ key: "ArrowDown" }), visible)).toBe(true);
  expect(s.accept(tab({ key: "ArrowDown", repeat: true }), visible)).toBe(true);
  expect(s.preview()?.command).toBe("git checkout");
  expect(s.sent.join("")).toBe("git ch");
});

it("retriggers after deleting whitespace and correcting an unmatched prefix", async () => {
  const s = await shell();
  s.type("git ");
  await s.output("git ");
  expect(s.preview()?.candidates).toContain("git checkout");
  for (let attempt = 0; attempt < 3; attempt++) {
    s.key("\x7f");
    await s.output("\b \b");
    expect(s.preview()).toBeNull();
    s.type("c");
    await s.output("c");
    expect(s.preview()).toBeNull();
    s.key("\x7f");
    await s.output("\b \b");
    s.type(" ");
    await s.output(" ");
    expect(s.preview()?.candidates).toContain("git checkout");
  }
  for (let i = 0; i < 4; i++) {
    s.key("\x7f");
    await s.output("\b \b");
  }
  s.type("gix");
  await s.output("gix");
  expect(s.preview()).toBeNull();
  s.key("\x7f");
  await s.output("\b \b");
  expect(s.preview()?.command).toBe("git");
});

it.each(["\x7f", "\b"])(
  "retains completion while repeated deletion echoes arrive in batches (%j)",
  async (key) => {
    const s = await shell();
    s.type("git checkout");
    await s.output("git checkout");
    for (let index = 0; index < 6; index++) s.key(key, { repeat: index > 0 });
    expect(s.preview()).toBeNull();
    await s.output("\b \b".repeat(2));
    expect(s.preview()).toBeNull();
    expect(s.accept()).toBe(false);
    await s.output("\b \b".repeat(4));
    expect(s.preview()?.prefix).toBe("git ch");
    expect(s.accept()).toBe(true);
    expect(s.sent.join("")).toBe("git checkout" + key.repeat(6) + "eckout");
  },
);

it("retains completion when typing follows deletion before the shell catches up", async () => {
  const s = await shell();
  s.type("git checkout");
  await s.output("git checkout");
  for (let index = 0; index < 6; index++) s.key("\x7f", { repeat: true });
  s.type("er");
  await s.output("\b \b".repeat(3));
  expect(s.preview()).toBeNull();
  await s.output("\b \b".repeat(3) + "e");
  expect(s.preview()).toBeNull();
  await s.output("r");
  expect(s.preview()?.command).toBe("git cherry-pick");
  expect(s.accept()).toBe(true);
});

it("waits through split readline erase sequences during held deletion", async () => {
  const s = await shell();
  s.type("git checkout");
  await s.output("git checkout");
  for (let index = 0; index < 6; index++) s.key("\x7f", { repeat: true });
  for (let index = 0; index < 6; index++) {
    await s.output("\b");
    expect(s.preview()).toBeNull();
    await s.output(" ");
    expect(s.preview()).toBeNull();
    await s.output("\b");
  }
  expect(s.preview()?.prefix).toBe("git ch");
  expect(s.accept()).toBe(true);
});

it("invalidates pending deletion for unexpected output and later unsolicited edits", async () => {
  const s = await shell();
  s.type("git checkout");
  await s.output("git checkout");
  s.key("\x7f");
  await s.output("\r$ malicious");
  expect(s.preview()).toBeNull();
  await s.output("\r$ git checkou\x1b[K");
  expect(s.preview()).toBeNull();
  await s.output("\r\n$ ");
  s.type("git checkout");
  await s.output("git checkout");
  for (let index = 0; index < 6; index++) s.key("\x7f", { repeat: true });
  await s.output("\b \b".repeat(6));
  expect(s.preview()?.prefix).toBe("git ch");
  await s.output("\b \b");
  expect(s.preview()).toBeNull();
  expect(s.accept()).toBe(false);
});

it("accepts one token at a time and continues suggesting after completion", async () => {
  const s = await shell();
  s.setHistory(["git checkout .", 'git checkout "feature branch" --track']);
  s.type("gi");
  await s.output("gi");
  expect(s.preview()?.candidates).toEqual(["git"]);
  expect(s.accept()).toBe(true);
  await s.output("t");
  s.type(" ");
  await s.output(" ");
  expect(s.preview()?.command).toBe("git checkout");
  expect(s.accept()).toBe(true);
  await s.output("checkout");
  s.type(" ");
  await s.output(" ");
  expect(s.preview()?.candidates).toEqual(["git checkout .", 'git checkout "feature branch"']);
  expect(s.sent.join("")).toBe("git checkout ");
});

it("bounds next-argument candidates and never appends a shell operator or command tail", async () => {
  const s = await shell();
  s.setHistory([
    "git checkout branch && echo done",
    ...Array.from({ length: 20 }, (_, i) => `git checkout branch-${i} --force`),
  ]);
  s.type("git checkout ");
  await s.output("git checkout ");
  expect(s.preview()?.candidates).toHaveLength(8);
  expect(s.preview()?.candidates[0]).toBe("git checkout branch");
  expect(s.preview()?.candidates.every((value) => !value.includes(" --force"))).toBe(true);
});

it("rechecks the rendered suggestion after history invalidation", async () => {
  const s = await shell();
  s.type("git ch");
  await s.output("git ch");
  const before = s.preview();
  s.setHistory(["git checkout feature-1"]);
  expect(s.accept(tab(), before)).toBe(false);
  expect(s.preview()?.suffix).toBe("eckout");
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
  expect(s.preview()?.suffix).toBe("ool");
  expect(s.accept()).toBe(true);
  expect(s.sent.join("")).toBe("deploy-tool");
});

it.each(["g", "git"])("retains shell Tab at %j", async (input) => {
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
