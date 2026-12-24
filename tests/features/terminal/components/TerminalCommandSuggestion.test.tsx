import { act, render } from "@testing-library/react";
import { Terminal } from "@xterm/xterm";
import { afterEach, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { TerminalCommandSuggestion } from "@/features/terminal/components/TerminalCommandSuggestion";
import { localSuggestionHistory } from "@/features/terminal/runtime/terminalSuggestionHistory";
import { api } from "@/lib/api/ipc";
import type { HistoryEntry } from "@/lib/api/types";
import { domainEvents } from "@/lib/events/domain";

const dispose: (() => void)[] = [];
afterEach(() => dispose.splice(0).forEach((release) => release()));

function entry(hostId: string, command: string): HistoryEntry {
  return { hostId, command, id: 1, executedAt: 1 };
}

function setup(hostId: string | null) {
  const terminal = new Terminal({ allowProposedApi: true });
  let keyDown!: Parameters<Terminal["onKey"]>[0];
  Object.defineProperties(terminal, {
    element: { value: document.createElement("div") },
    dimensions: { value: { css: { cell: { width: 8, height: 16 } } } },
    onKey: {
      value: (listener: typeof keyDown) => {
        keyDown = listener;
        return { dispose: vi.fn() };
      },
    },
  });
  const controlsRef = {
    current: null as { accept(event: KeyboardEvent): boolean; clear(): void } | null,
  };
  const checkpointing = { current: false };
  const component = (id: string | null) => (
    <TerminalCommandSuggestion
      terminal={terminal}
      controlsRef={controlsRef}
      checkpointing={checkpointing}
      history={localSuggestionHistory}
      hostId={id}
    />
  );
  const view = render(component(hostId));
  dispose.push(() => {
    view.unmount();
    terminal.dispose();
  });
  const echo = (text: string) =>
    act(async () => {
      await new Promise<void>((resolve) => {
        const listener = terminal.onWriteParsed(() => {
          listener.dispose();
          resolve();
        });
        terminal.write(text);
      });
    });
  return {
    switchHost: (id: string) => view.rerender(component(id)),
    unmount: view.unmount,
    type: async (text: string) => {
      await echo("\r\n$ ");
      act(() => {
        for (const key of text) {
          keyDown({ key, domEvent: new KeyboardEvent("keydown") });
          terminal.input(key);
        }
      });
      await echo(text);
    },
    commands: () => [...view.container.querySelectorAll("code")].map((code) => code.textContent),
    hints: () => view.container.querySelectorAll("kbd"),
    selected: () => view.container.querySelector('code[data-selected="true"]')?.textContent,
    accept: (key = "Tab") => controlsRef.current?.accept(new KeyboardEvent("keydown", { key })),
  };
}

it("highlights the candidate selected with the terminal arrow keys and dismisses with Escape", async () => {
  vi.spyOn(api, "historyList").mockResolvedValue([]);
  const s = setup("one");
  await s.type("git ch");
  expect(s.selected()).toBe("git checkout");
  expect(s.hints()).toHaveLength(0);
  act(() => expect(s.accept("ArrowDown")).toBe(true));
  expect(s.selected()).toBe("git cherry-pick");
  act(() => expect(s.accept("Escape")).toBe(true));
  expect(s.commands()).toEqual([]);
});

it("refreshes only this host's saved history and drops removed commands before a new read", async () => {
  const list = vi
    .spyOn(api, "historyList")
    .mockResolvedValue([entry("one", "git checkout demo"), entry("two", "git checkout private")]);
  const s = setup("one");
  await s.type("git ch");
  expect(list).toHaveBeenCalledWith("one", 100);
  expect(s.commands()).toEqual(["git checkout", "git cherry-pick"]);
  act(() => domainEvents.historyChanged("two"));
  expect(list).toHaveBeenCalledOnce();
  list.mockResolvedValue([]);
  await act(async () => domainEvents.historyChanged("one"));
  expect(s.commands()).toEqual(["git checkout", "git cherry-pick"]);
  s.unmount();
  act(() => domainEvents.historyChanged("one"));
  expect(list).toHaveBeenCalledTimes(2);
});

it("never displays or accepts another host's preview or late history", async () => {
  let resolve!: (entries: HistoryEntry[]) => void;
  const list = vi
    .spyOn(api, "historyList")
    .mockResolvedValueOnce([entry("one", "deploy private")])
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce([entry("three", "deploy public")]);
  const s = setup("one");
  await s.type("dep");
  expect(s.commands()).toEqual(["deploy"]);
  s.switchHost("two");
  expect(s.commands()).toEqual([]);
  expect(s.accept()).toBe(false);
  s.switchHost("three");
  await s.type("dep");
  await act(async () => resolve([entry("two", "deploy stale")]));
  expect(list).toHaveBeenLastCalledWith("three", 100);
  expect(s.commands()).toEqual(["deploy"]);
});

it("keeps built-ins available without a host and on history read failure", async () => {
  const list = vi.spyOn(api, "historyList").mockRejectedValue(new Error("unavailable"));
  const s = setup(null);
  await s.type("git ch");
  expect(list).not.toHaveBeenCalled();
  expect(s.commands()).toEqual(["git checkout", "git cherry-pick"]);
  s.switchHost("one");
  await s.type("git ch");
  expect(list).toHaveBeenCalledOnce();
  expect(s.commands()).toEqual(["git checkout", "git cherry-pick"]);
});
