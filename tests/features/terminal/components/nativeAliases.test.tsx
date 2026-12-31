import "@/i18n/i18n";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeWorkspaceFrame } from "@/components/layout/NativeWorkspaceFrame";
import { PanelWorkspace } from "@/components/layout/panels/PanelWorkspace";
import {
  useNativeTerminalTitle,
  useSatelliteTerminalTabs,
} from "@/features/terminal/components/nativeTerminalTabs";
import { useLocalPanelScope } from "@/lib/panels/local/localWorkspaceScope";
import { useWindowViews, type WindowViewRecord } from "@/lib/panels/native/windowViews";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import { createPanelViewState } from "@/lib/panels/state/viewState";
import { startTerminalWindowPublication } from "@/features/terminal/runtime/terminalWindowPublication";
import { useSsh } from "@/store/session/ssh";
import { useWorkspace } from "@/store/workspace";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import type { WindowModelAppearance } from "@/app/windows/panelReadModels";

const panelId = "terminal:s1";
const lease = { panelId, windowId: "satellite", generation: 3 };
const action = vi.fn().mockResolvedValue(null);
const client = { action, windowId: "satellite" } as unknown as PanelWindowClient;
let record: WindowViewRecord;
function publish(changes: Partial<WindowViewRecord> = {}) {
  record = { ...record, ...changes };
  useWindowViews.setState({ entries: new Map([[panelId, record]]) });
}
beforeEach(() => {
  action.mockClear();
  publish({
    panelId,
    key: "initial",
    lease,
    controller: createPanelViewState(),
    staged: false,
    moving: false,
  });
});
afterEach(() => {
  useWindowViews.setState({ entries: new Map() });
});

function View({ model }: { model: WindowViewRecord }) {
  useNativeTerminalTitle(model, "Staging", "Logs");
  const scope = useLocalPanelScope()!;
  return (
    <NativeWorkspaceFrame scope={scope} title="Logs">
      <span>Connected</span>
    </NativeWorkspaceFrame>
  );
}
function Satellite() {
  const tabs = useSatelliteTerminalTabs(client);
  const current = useWindowViews((state) => state.entries.get(panelId));
  return (
    <>
      <PanelWorkspace
        entries={
          current
            ? [
                {
                  id: panelId,
                  key: current.key,
                  ...tabs.tab(current),
                  content: <View model={current} />,
                },
              ]
            : []
        }
      />
      {tabs.dialog}
    </>
  );
}
function more() {
  fireEvent.click(screen.getByRole("button", { name: "More" }));
}
function edit() {
  more();
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename terminal tab" }));
  const field = screen.getByRole("textbox", { name: "Tab alias" }) as HTMLInputElement;
  expect(field.value).toBe("Logs");
  fireEvent.change(field, { target: { value: "  Build  " } });
}

it("shows the true host on hover and sends only the trimmed alias and current lease", async () => {
  render(<Satellite />);
  expect(screen.getByRole("tab").title).toBe("Logs · Staging");
  edit();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(action).toHaveBeenCalledExactlyOnceWith(lease, {
    kind: "terminal",
    command: { operation: "setAlias", alias: "Build" },
  });
});

it("offers the same reset in a floating terminal without a second workspace store", async () => {
  render(<Satellite />);
  more();
  fireEvent.click(screen.getByRole("menuitem", { name: "Open as a floating window" }));
  edit();
  const dialogs = screen.getAllByRole("dialog");
  fireEvent.click(within(dialogs.at(-1)!).getByRole("button", { name: "Reset" }));
  await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(1));
  expect(action).toHaveBeenCalledExactlyOnceWith(lease, {
    kind: "terminal",
    command: { operation: "setAlias", alias: "" },
  });
});

it.each([
  { moving: true },
  { staged: true },
  { lease: { ...lease, generation: 4 } },
  { key: "new renderer" },
])("retires unfinished edits on a change of ownership %o", (changes) => {
  render(<Satellite />);
  edit();
  act(() => publish(changes));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(action).not.toHaveBeenCalled();
  if ("moving" in changes || "staged" in changes) {
    more();
    expect(screen.queryByRole("menuitem", { name: "Rename terminal tab" })).toBeNull();
  }
});

it("publishes the alias separately and never renames the PTY or another tab", async () => {
  const session = {
    id: "s1",
    title: "Staging",
    hostId: "saved",
    address: "dev@host",
    cols: 80,
    rows: 25,
    connectedAt: 0,
  };
  const previous = usePanelWindows.getState().snapshot;
  useWorkspace.setState(useWorkspace.getInitialState());
  useSsh.setState({ sessions: [session] });
  useWorkspace.getState().openTerminal(session);
  usePanelWindows.setState({
    snapshot: {
      ...previous,
    terminalViews: [{ panelId, allowMove: true }],
    },
  });
  const sent: unknown[] = [];
  const control = vi.fn(async (command: { action: string; model?: unknown }) => {
    if (command.action === "publishModel") sent.push(command.model);
    return "publisher";
  });
  const publication = startTerminalWindowPublication(
    { control } as unknown as PanelWindowClient,
    () => ({}) as WindowModelAppearance,
    (error) => {
      throw error;
    },
  );
  try {
    await waitFor(() => expect(sent).toHaveLength(1));
    useWorkspace.getState().setTerminalAlias(panelId, "Logs");
    await waitFor(() =>
      expect(sent.at(-1)).toMatchObject({ terminal: { session, alias: "Logs" } }),
    );
    useWorkspace.getState().setTerminalAlias(panelId, "");
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.at(-1)).toEqual(sent[0]);
    expect(useSsh.getState().sessions[0]).toBe(session);
  } finally {
    publication.dispose();
    usePanelWindows.setState({ snapshot: previous });
  }
});
