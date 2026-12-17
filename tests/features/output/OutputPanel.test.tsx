import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { clearLocalDiagnostics } from "@/lib/diagnostics";
import i18n from "@/i18n/i18n";
import { OutputPanel } from "@/features/output/OutputPanel";
import { useTabBarContent } from "@/store/workspace/tabBar";
import { useNavigation } from "@/store/workspace/navigation";
import {
  boundOutput,
  formatOutput,
  matchesOutput,
  parseDiagnostic,
  snapshotEntries,
} from "@/features/output/model";

const api = vi.hoisted(() => ({
  logsOutputRead: vi.fn(),
  openLatestLog: vi.fn(),
  openLogDir: vi.fn(),
  clipboardWriteText: vi.fn(),
}));
vi.mock("@/lib/api/ipc", () => ({ api, isTauri: () => true }));
vi.mock("@/store/plugins", () => ({
  usePlugins: (select: (state: unknown) => unknown) => select({ items: [] }),
}));
vi.mock("@/store/preferences/settings", () => ({
  useSettings: (select: (state: unknown) => unknown) =>
    select({
      info: {
        name: "Tunnelde",
        version: "1.2.3",
        os: "windows",
        arch: "x86_64",
        tauriVersion: "2",
        debug: false,
      },
    }),
}));
vi.mock("@/store/session/ssh", () => ({
  useSsh: (select: (state: unknown) => unknown) => select({ sessions: [] }),
}));
const cursor = { filename: "2026-11-08.tunnelde.jsonl.log", offset: 100, operationId: 0 };
const diagnostic = JSON.stringify({
  timestamp: "2026-11-08T02:44:42Z",
  level: "WARN",
  target: "tunnelde_lib::commands",
  fields: {
    message: "plugin start failed",
    plugin_id: "formatter",
    reason: "plugin.engine.unsupported",
  },
});
const snapshot = { diagnostic: diagnostic + "\n", operations: [], cursor, truncated: false };

beforeEach(async () => {
  vi.clearAllMocks();
  clearLocalDiagnostics();
  await i18n.changeLanguage("en-US");
  Object.defineProperty(document, "hidden", { value: false, configurable: true });
  api.logsOutputRead.mockResolvedValue(snapshot);
  api.openLatestLog.mockResolvedValue(undefined);
  api.openLogDir.mockResolvedValue(undefined);
  api.clipboardWriteText.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

it("parses plugin fields, module and severity without losing the failure reason", () => {
  const entry = { ...parseDiagnostic(diagnostic), id: 1 };
  expect(entry).toMatchObject({
    plugin: "formatter",
    domain: "commands",
    level: "WARN",
    message: "plugin start failed · reason=plugin.engine.unsupported",
  });
  expect(matchesOutput(entry, "plugin:formatter", "unsupported", "WARN")).toBe(true);
  expect(matchesOutput(entry, "plugin:other", "", "TRACE")).toBe(false);
  expect(matchesOutput(entry, "domain:commands", "", "ERROR")).toBe(false);
  expect(parseDiagnostic("plain text\u001b[31m").message).toBe("plain text");
  expect(
    parseDiagnostic(
      JSON.stringify({ fields: { message: "fine", level: "debug", plugin: "other" } }),
    ),
  ).toMatchObject({ level: "DEBUG", plugin: "other" });
});

it("renders complete error stacks as readable multiline output", () => {
  const entry = parseDiagnostic(
    JSON.stringify({
      level: "ERROR",
      fields: {
        message: "Operation failed",
        stack: "Error: failed\n    at run (assets/App.js:2:4)\n    at invoke (src/lib/api.ts:8:1)",
      },
    }),
  );
  expect(entry.message).toContain("stack:\nError: failed");
  expect(entry.message).toContain("    at invoke (src/lib/api.ts:8:1)");
  expect(formatOutput({ ...entry, id: 1 })).toContain("stack:\nError: failed");
});

it("bounds retained content and merges operation records in timestamp order", () => {
  let id = 0;
  const entries = snapshotEntries(
    { ...snapshot, operations: [{ id: 1, timestamp: 1, action: "host.create", target: "opaque" }] },
    () => ++id,
  );
  expect(entries[0]?.kind).toBe("operations");
  const huge = boundOutput(
    Array.from({ length: 3000 }, (_, i) => ({ ...entries[1]!, id: i, message: "x".repeat(30000) })),
  );
  expect(huge.omitted).toBe(true);
  expect(huge.entries.at(-1)?.id).toBe(2999);
  expect(huge.entries.reduce((sum, item) => sum + item.message.length, 0)).toBeLessThan(
    1024 * 1024,
  );
});

it("uses explicit shared-log domains for source and plugin filtering", () => {
  const entry = {
    ...parseDiagnostic(
      JSON.stringify({
        level: "ERROR",
        target: "tunnelde_lib::diagnostics",
        fields: {
          message: "Connection failed",
          domain: "plugins.example.connection",
          plugin_id: "example",
          operation: "connect",
          request_id: "req-1",
          context: '{"status":403}',
        },
      }),
    ),
    id: 1,
  };
  expect(entry).toMatchObject({
    level: "ERROR",
    domain: "plugins.example.connection",
    plugin: "example",
  });
  expect(
    matchesOutput(
      entry,
      "domain:plugins.example.connection",
      "@plugin:example @level:ERROR",
      "WARN",
    ),
  ).toBe(true);
  expect(entry.message).toContain("request_id=req-1");
  expect(entry.message).not.toContain("domain=");
});

it("renders readable output, filters plugin channels, copies and clears without deleting logs", async () => {
  render(<OutputPanel active />);
  expect(await screen.findByText(/plugin start failed · reason=/)).toBeTruthy();
  expect(screen.queryByText(/"timestamp":/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Output channel" }));
  fireEvent.click(screen.getByRole("option", { name: "Plugin: formatter" }));
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy displayed output" }));
  expect(api.clipboardWriteText).toHaveBeenCalledWith(
    expect.stringContaining("[WARN] [formatter]"),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Filter output…" }), {
    target: { value: "missing" },
  });
  expect(screen.getByText("No entries match these filters.")).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox", { name: "Filter output…" }), {
    target: { value: "" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Clear displayed output" }));
  expect(screen.queryByText(/plugin start failed · reason=/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Open original log" }));
  expect(api.openLatestLog).toHaveBeenCalledOnce();
});

it("stops polling when hidden and resumes from the last cursor without reloading old output", async () => {
  const view = render(<OutputPanel active />);
  await screen.findByText(/plugin start failed · reason=/);
  vi.useFakeTimers();
  view.rerender(<OutputPanel active={false} />);
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(api.logsOutputRead).toHaveBeenCalledTimes(1);
  api.logsOutputRead.mockResolvedValue({ ...snapshot, diagnostic: "" });
  view.rerender(<OutputPanel active />);
  await act(() => Promise.resolve());
  expect(api.logsOutputRead).toHaveBeenLastCalledWith(cursor);
  expect(screen.getAllByText(/plugin start failed · reason=/)).toHaveLength(1);
});

it("surfaces read failures and permits retry; runtime information does not depend on log success", async () => {
  api.logsOutputRead.mockRejectedValueOnce(new Error("Read failed"));
  render(<OutputPanel active />);
  expect(await screen.findByRole("alert")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Refresh" }));
  await screen.findByText(/plugin start failed · reason=/);
  expect(screen.getByRole("alert").textContent).not.toContain("Read failed");
  fireEvent.click(screen.getByRole("button", { name: "Output channel" }));
  fireEvent.click(screen.getByRole("option", { name: "Runtime information" }));
  expect(screen.getByText(/Tunnelde 1.2.3/)).toBeTruthy();
});

it("does not read logs while the panel is inactive", () => {
  useNavigation.setState({ activeSidebar: "hosts" });
  render(<OutputPanel active={false} />);
  expect(api.logsOutputRead).not.toHaveBeenCalled();
});

it("only formats clipboard text when copying the current filtered output", async () => {
  const format = vi.spyOn(await import("@/features/output/model"), "formatOutput");
  api.logsOutputRead.mockResolvedValue({
    ...snapshot,
    diagnostic: Array.from({ length: 100 }, (_, i) =>
      JSON.stringify({ timestamp: "2026-11-08T02:44:42Z", fields: { message: `row-${i}` } }),
    ).join("\n"),
  });
  const { container } = render(<OutputPanel active />);
  await screen.findByText("row-99");
  fireEvent.change(container.querySelector("input")!, { target: { value: "row-99" } });
  expect(screen.queryByText("row-98")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  expect(format).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy displayed output" }));
  expect(format).toHaveBeenCalledOnce();
  expect(api.clipboardWriteText).toHaveBeenCalledWith(
    container.querySelector(".output-panel__lines")!.textContent!.trimEnd(),
  );
});

it("keeps severity, source, time and message separately styled while copying the same plain text", async () => {
  const levels = ["TRACE", "DEBUG", "INFO", "WARN", "ERROR"];
  api.logsOutputRead.mockResolvedValue({
    ...snapshot,
    diagnostic: levels
      .map((level) => JSON.stringify({ ...JSON.parse(diagnostic), level }))
      .join("\n"),
  });
  const { container } = render(<OutputPanel active />);
  await waitFor(() => expect(container.querySelectorAll(".output-panel__line")).toHaveLength(5));
  for (const level of levels) {
    const line = container.querySelector(`.output-panel__line.is-${level.toLowerCase()}`)!;
    expect(line.querySelector(".output-panel__level")?.textContent).toBe(`[${level}]`);
    expect(line.querySelector(".output-panel__source")?.textContent).toBe("[formatter]");
    expect(line.querySelector(".output-panel__time")?.textContent?.trim()).toBeTruthy();
    expect(line.textContent).toBe(
      formatOutput({ ...parseDiagnostic(diagnostic), id: 1, level }) + "\n",
    );
  }
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy displayed output" }));
  expect(api.clipboardWriteText).toHaveBeenCalledWith(
    container.querySelector(".output-panel__lines")!.textContent!.trimEnd(),
  );
});

it("preserves plain-text formatting for untimestamped and empty messages", async () => {
  api.logsOutputRead.mockResolvedValue({
    ...snapshot,
    diagnostic: ["  indented output  ", JSON.stringify({ fields: { message: "   " } })].join("\n"),
  });
  const { container } = render(<OutputPanel active />);
  await waitFor(() => expect(container.querySelectorAll(".output-panel__line")).toHaveLength(2));
  const lines = container.querySelectorAll(".output-panel__line");
  expect(lines[0]!.textContent).toBe("[INFO] [application]   indented output\n");
  expect(lines[1]!.textContent).toBe("[INFO] [application]\n");
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy displayed output" }));
  expect(api.clipboardWriteText).toHaveBeenCalledWith(
    container.querySelector(".output-panel__lines")!.textContent!.trimEnd(),
  );
});

it("renders the full remote output controls without starting a satellite log reader and restores its filters", async () => {
  const { OutputModelScope } = await import("@/lib/panels/models/outputModel");
  const { PanelViewStateScope, createPanelViewState } =
    await import("@/lib/panels/state/viewState");
  const remote = {
    entries: [{ ...parseDiagnostic(diagnostic), id: 4 }],
    truncated: false,
    error: "",
    info: null,
    plugins: [],
    sessionCount: 6,
    refresh: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn(),
    copy: vi.fn().mockResolvedValue(undefined),
    openLatest: vi.fn().mockResolvedValue(undefined),
    openDirectory: vi.fn().mockResolvedValue(undefined),
  };
  const state = createPanelViewState();
  const tree = (controller: typeof state) => (
    <OutputModelScope value={remote}>
      <PanelViewStateScope controller={controller}>
        <OutputPanel active />
      </PanelViewStateScope>
    </OutputModelScope>
  );
  const view = render(tree(state));
  expect(api.logsOutputRead).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy displayed output" }));
  expect(remote.copy).toHaveBeenCalledWith(expect.stringContaining("[WARN] [formatter]"));
  expect(api.clipboardWriteText).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Clear displayed output" }));
  expect(remote.clear).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Refresh" }));
  expect(remote.refresh).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Open original log" }));
  expect(remote.openLatest).toHaveBeenCalledOnce();
  expect(api.openLatestLog).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "Filter output…" }), {
    target: { value: "@level:WARN failed" },
  });
  const capsule = state.capture();
  expect(capsule.fields["output.query"]).toBe("@level:WARN failed");
  view.unmount();
  render(tree(createPanelViewState(capsule)));
  expect((screen.getByRole("textbox", { name: "Filter output…" }) as HTMLInputElement).value).toBe(
    "@level:WARN failed",
  );
  expect(api.logsOutputRead).not.toHaveBeenCalled();
});

it("bounds UTF-8 JSON including non-ASCII messages and metadata rather than only UTF-16 message lengths", () => {
  const entry = {
    ...parseDiagnostic(diagnostic),
    id: 1,
    domain: "中文".repeat(100),
    message: '汉😀\\"'.repeat(2000),
  };
  const result = boundOutput(Array.from({ length: 2000 }, (_, i) => ({ ...entry, id: i })));
  expect(result.omitted).toBe(true);
  expect(result.entries.at(-1)?.id).toBe(1999);
  expect(new TextEncoder().encode(JSON.stringify(result.entries)).length).toBeLessThanOrEqual(
    1024 * 1024 + 2,
  );
});

it.each([false, true])(
  "keeps output actions only beside filters, without tab contributions (docked=%s)",
  async (docked) => {
    const { container } = render(<OutputPanel active docked={docked} />);
    await screen.findByText(/plugin start failed · reason=/);
    const toolbar = container.querySelector(".output-panel__filters")!;
    expect(
      useTabBarContent.getState().items.filter((item) => item.tabId === "sidebar:output"),
    ).toEqual([]);
    for (const label of [
      "Follow latest output",
      "Clear displayed output",
      "Output actions",
      "Output channel",
      "Minimum log level",
    ])
      expect(screen.getByRole("button", { name: label }).closest(".output-panel__filters")).toBe(
        toolbar,
      );
  },
);

it("shows partial output and replaces a memory copy when the same event reaches disk", async () => {
  const line = JSON.stringify({
    level: "ERROR",
    timestamp: "2026-11-23T10:00:00Z",
    fields: { message: "A diagnostic", event_id: "test-reference", domain: "frontend.settings" },
  });
  api.logsOutputRead.mockResolvedValueOnce({
    ...snapshot,
    diagnostic: "",
    diagnosticError: true,
    diskUnavailable: true,
    memory: line,
    operations: [{ id: 2, timestamp: 1, action: "host.create", target: null }],
  });
  const view = render(<OutputPanel active />);
  await screen.findByText("Could not read the diagnostic log.");
  expect(screen.getByText("host.create")).toBeTruthy();
  expect(screen.getAllByText(/A diagnostic/)).toHaveLength(1);
  expect(view.container.querySelector(".output-panel__lines")?.textContent).toContain("Not saved");
  api.logsOutputRead.mockResolvedValue({ ...snapshot, diagnostic: line, memory: line });
  fireEvent.click(screen.getByRole("button", { name: "Output actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Refresh" }));
  await waitFor(() => expect(screen.queryByText("Could not read the diagnostic log.")).toBeNull());
  const event = screen.getByText(/test-reference/);
  expect(event.parentElement?.textContent).not.toContain("Not saved");
  expect(screen.getAllByText(/test-reference/)).toHaveLength(1);
});
