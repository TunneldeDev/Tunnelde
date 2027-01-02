import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalPluginInstall } from "@/features/plugins/components/LocalPluginInstall";
import i18n from "@/i18n/i18n";
import { deferred, plugin } from "../../../fixtures/plugins";
const mock = vi.hoisted(() => ({ listen: vi.fn(), inspect: vi.fn() }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: mock.listen, listen: mock.listen }),
}));
vi.mock("@/lib/api/ipc", () => ({ api: { pluginInspect: mock.inspect }, isTauri: () => true }));
beforeEach(async () => {
  vi.resetAllMocks();
  await i18n.changeLanguage("en-US");
  mock.listen.mockResolvedValue(vi.fn());
  mock.inspect.mockResolvedValue(plugin);
});
describe("native plugin package drops", () => {
  it("does not inspect a Finder drop over files when the plugin sidebar is at half the coordinates", async () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    vi.stubGlobal("devicePixelRatio", 2);
    const { container } = render(
      <>
        <aside className="plugins-sidebar">
          <LocalPluginInstall request={0} />
        </aside>
        <main className="sftp-pane" />
      </>,
    );
    const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: (x: number) => container.querySelector(x < 300 ? "aside" : "main"),
    });
    try {
      await waitFor(() =>
        expect(mock.listen).toHaveBeenCalledWith("ui://finder-drop", expect.any(Function)),
      );
      const onDrop = mock.listen.mock.calls[0]![1];
      act(() =>
        onDrop({
          payload: {
            paths: ["/tmp/file.zip"],
            position: { x: 480, y: 300 },
            webviewHeight: window.innerHeight,
          },
        }),
      );
      expect(mock.inspect).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      if (original) Object.defineProperty(document, "elementFromPoint", original);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  });

  it("ignores hidden sidebars and re-inspects a repeated package drop", async () => {
    const { container, rerender } = render(
      <aside className="plugins-sidebar" hidden>
        <LocalPluginInstall request={0} />
      </aside>,
    );
    const hit = vi.fn(() => container.querySelector("aside"));
    const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: hit });
    try {
      await waitFor(() => expect(mock.listen).toHaveBeenCalledOnce());
      const onDrop = mock.listen.mock.calls[0]![0] as (event: unknown) => void;
      const event = {
        payload: {
          type: "drop",
          paths: ["D:\\plugins\\formatter.zip"],
          position: { x: 10, y: 10 },
        },
      };
      act(() => onDrop(event));
      expect(mock.inspect).not.toHaveBeenCalled();
      rerender(
        <aside className="plugins-sidebar">
          <LocalPluginInstall request={0} />
        </aside>,
      );
      act(() => onDrop(event));
      await screen.findByText("Formatter", { selector: "strong" });
      expect(mock.inspect).toHaveBeenCalledOnce();
      act(() => onDrop(event));
      await waitFor(() => expect(mock.inspect).toHaveBeenCalledTimes(2));
      expect(mock.inspect).toHaveBeenLastCalledWith("D:\\plugins\\formatter.zip");
    } finally {
      if (original) Object.defineProperty(document, "elementFromPoint", original);
      else Reflect.deleteProperty(document, "elementFromPoint");
    }
  });

  it("disposes a native listener that finishes registering after unmount", async () => {
    const listener = deferred<() => void>(),
      dispose = vi.fn();
    mock.listen.mockReturnValue(listener.promise);
    const view = render(<LocalPluginInstall request={0} />);
    view.unmount();
    await act(async () => {
      listener.resolve(dispose);
      await listener.promise;
    });
    expect(dispose).toHaveBeenCalledOnce();
  });
});

test("shows frontend bundle size and blocks packages above the execution limit", async () => {
  mock.inspect.mockResolvedValue({ ...plugin, frontendAssetBytes: 33 * 1024 * 1024 });
  const { container } = render(
    <aside className="plugins-sidebar">
      <LocalPluginInstall request={0} />
    </aside>,
  );
  await waitFor(() => expect(mock.listen).toHaveBeenCalledOnce());
  const onDrop = mock.listen.mock.calls[0]![0] as (event: unknown) => void;
  const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => container.querySelector("aside"),
  });
  try {
    act(() =>
      onDrop({
        payload: { type: "drop", paths: ["/tmp/large-plugin"], position: { x: 1, y: 1 } },
      }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("33.00 MiB");
    expect((screen.getByRole("button", { name: "Install" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  } finally {
    if (original) Object.defineProperty(document, "elementFromPoint", original);
    else Reflect.deleteProperty(document, "elementFromPoint");
  }
});
