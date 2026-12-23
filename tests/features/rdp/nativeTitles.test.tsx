import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useNativeRdpTitle, useNativeRdpTitles } from "@/features/rdp/nativeTitles";
import { useWindowViews, type WindowViewRecord } from "@/lib/panels/native/windowViews";
import { createPanelViewState } from "@/lib/panels/state/viewState";

afterEach(() => {
  useWindowViews.setState({ entries: new Map() });
  expect(useNativeRdpTitles.getState().titles).toEqual({});
});

it("keeps a replacement's title when the retired renderer updates or cleans up", () => {
  const first: WindowViewRecord = {
    panelId: "rdp:test",
    key: "offer-one",
    staged: true,
    controller: createPanelViewState(),
  };
  useWindowViews.setState({ entries: new Map([[first.panelId, first]]) });
  const oldView = renderHook((host) => useNativeRdpTitle(first, { host, port: 3389 }), {
    initialProps: "first.example",
  });
  const second = { ...first, key: "offer-two", controller: createPanelViewState() };
  act(() => useWindowViews.setState({ entries: new Map([[second.panelId, second]]) }));
  const newView = renderHook(() =>
    useNativeRdpTitle(second, { host: "second.example", port: 3390 }),
  );
  oldView.rerender("retired.example");
  oldView.unmount();
  expect(useNativeRdpTitles.getState().titles).toEqual({
    [second.panelId]: { key: second.key, title: "second.example:3390" },
  });
  newView.unmount();
});

it("rejects a different controller even when the panel and key match", () => {
  const current: WindowViewRecord = {
    panelId: "rdp:test",
    key: "offer-one",
    staged: true,
    controller: createPanelViewState(),
  };
  useWindowViews.setState({ entries: new Map([[current.panelId, current]]) });
  const stale = { ...current, controller: createPanelViewState() };
  const view = renderHook(() => useNativeRdpTitle(stale, { host: "stale.example", port: 3389 }));
  expect(useNativeRdpTitles.getState().titles).toEqual({});
  view.unmount();
});
