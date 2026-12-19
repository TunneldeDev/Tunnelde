import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api/ipc";
import * as ipc from "@/lib/api/ipc";
import type { PluginInfo } from "@/lib/api/types";
import { usePlugins } from "@/store/plugins";
import { usePluginSecurity } from "@/store/plugins/pluginSecurity";
import { useEditors } from "@/store/editors";
import { useEditorSyntax } from "@/features/editor/syntax/useEditorSyntax";

const base = {
  runtimeId: "boot:1",
  name: "Syntax",
  runtime: "node",
  status: "running",
  permissions: ["editor.read"],
  fingerprint: "first",
  views: [],
  commands: [{ id: "highlight", title: "Highlight", editor: { extensions: ["js"], syntax: true } }],
} as unknown as PluginInfo;
const first = { ...base, id: "first" } as PluginInfo;
const second = { ...base, id: "second", runtimeId: "boot:2", fingerprint: "second" } as PluginInfo;
const content = "const value = 42;\n".repeat(100);
const document = {
  tabId: "editor:fallback",
  documentId: "document-fallback",
  version: 1,
  path: "/file.js",
  name: "file.js",
  content,
  dirty: false,
};
beforeEach(() => {
  usePlugins.getState().resetAutomaticRecovery();
  useEditors.getState().discard(document.tabId);
  useEditors.setState({
    entries: {
      [document.tabId]: {
        tabId: document.tabId,
        documentId: document.documentId,
        version: document.version,
        sessionId: null,
        path: document.path,
        name: document.name,
        content,
        baseline: content,
        loading: false,
        saving: false,
        error: null,
      },
    },
  });
  usePlugins.setState({ items: [{ ...first }, { ...second }], stoppingIds: [] });
  usePluginSecurity.setState({
    state: {
      restricted: false,
      cliLocked: false,
      recoverySuggested: false,
      reason: null,
      grants: { first: ["editor.read"], second: ["editor.read"] },
    },
  });
  vi.spyOn(api, "pluginRun").mockResolvedValue({ tokens: [{ start: 0, end: 5, type: "keyword" }] });
});
async function highlighted() {
  const { result } = renderHook(() =>
    useEditorSyntax({ document, composing: false, enabled: true }),
  );
  await vi.waitFor(() => expect(api.pluginRun).toHaveBeenCalledOnce());
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return result;
}
describe("syntax provider eligibility fallback", () => {
  it("starts an approved highlighter on file open and wakes it after idle only for new demand", async () => {
    const stopped = { ...first, status: "stopped" as const, runtimeId: undefined };
    const start = vi.spyOn(api, "pluginStart").mockResolvedValue(first);
    usePlugins.setState({ items: [stopped] });
    const { result, rerender } = renderHook(
      (version: number) =>
        useEditorSyntax({ document: { ...document, version }, composing: false, enabled: true }),
      { initialProps: 1 },
    );
    await vi.waitFor(() => expect(result.current.highlighted).toBe(true));
    expect(start).toHaveBeenCalledOnce();
    expect(api.pluginRun).toHaveBeenCalledOnce();
    act(() => usePlugins.getState().apply(stopped));
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(start).toHaveBeenCalledOnce();
    rerender(2);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  });
  it.each(["disabled", "unapproved", "restricted", "inactive", "composing", "unmatched"])(
    "does not start for %s syntax",
    async (reason) => {
      const start = vi.spyOn(api, "pluginStart").mockResolvedValue(first);
      usePlugins.setState({
        items: [{ ...first, enabled: reason !== "disabled", status: "stopped" }],
      });
      usePluginSecurity.setState(({ state }) => ({
        state: {
          ...state,
          restricted: reason === "restricted",
          grants: reason === "unapproved" ? {} : state.grants,
        },
      }));
      renderHook(() =>
        useEditorSyntax({
          document: reason === "unmatched" ? { ...document, path: "other.txt" } : document,
          composing: reason === "composing",
          enabled: reason !== "inactive",
        }),
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
      expect(start).not.toHaveBeenCalled();
      expect(api.pluginRun).not.toHaveBeenCalled();
    },
  );
  it("skips a stopped first provider and invokes an authorized running second", async () => {
    usePlugins.setState({ items: [{ ...first, status: "stopped" }, { ...second }] });
    const result = await highlighted();
    expect(vi.mocked(api.pluginRun).mock.calls[0]?.[0]).toBe("second");
    expect(result.current.highlighted).toBe(true);
  });
  it("skips a revoked first provider and invokes an authorized second", async () => {
    vi.spyOn(ipc, "isTauri").mockReturnValue(true);
    usePluginSecurity.setState((state) => ({
      state: { ...state.state, grants: { second: ["editor.read"] } },
    }));
    await highlighted();
    expect(vi.mocked(api.pluginRun).mock.calls[0]?.[0]).toBe("second");
  });
  it("skips a stopping first provider and invokes an authorized second", async () => {
    usePlugins.setState({ items: [{ ...first }, { ...second }], stoppingIds: ["first"] });
    await highlighted();
    expect(vi.mocked(api.pluginRun).mock.calls[0]?.[0]).toBe("second");
  });
  it("activates the next provider after the first exhausts automatic attempts", async () => {
    const start = vi.spyOn(api, "pluginStart").mockImplementation(async (id) => {
      if (id === first.id) throw new Error("unavailable");
      return second;
    });
    usePlugins.setState({ items: [first, second].map((item) => ({ ...item, status: "stopped" })) });
    const { result } = renderHook(() =>
      useEditorSyntax({ document, composing: false, enabled: true }),
    );
    await vi.waitFor(() => expect(result.current.highlighted).toBe(true), { timeout: 3000 });
    expect(start.mock.calls.map(([id]) => id)).toEqual(["first", "first", "first", "second"]);
    expect(vi.mocked(api.pluginRun).mock.calls[0]?.[0]).toBe("second");
  });
});
