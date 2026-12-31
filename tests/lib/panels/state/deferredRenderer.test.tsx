import "@/i18n/i18n";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { deferredRenderer } from "@/lib/panels/state/deferredRenderer";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";

function Text({ source }: { source: string }) {
  return <p>{source}</p>;
}

it("shares a single load, commits only current props and caches the renderer across remounts", async () => {
  let finish!: (component: typeof Text) => void;
  const load = vi.fn(
    () =>
      new Promise<typeof Text>((resolve) => {
        finish = resolve;
      }),
  );
  const View = deferredRenderer(load);
  expect(load).not.toHaveBeenCalled();
  const ui = render(
    <>
      <View source="First" />
      <View source="Another" />
    </>,
  );
  ui.rerender(
    <>
      <View source="Replacement" />
      <View source="Another" />
    </>,
  );
  expect(load).toHaveBeenCalledOnce();
  await act(async () => finish(Text));
  expect(screen.queryByText("First")).toBeNull();
  expect(screen.getByText("Replacement")).toBeTruthy();
  expect(screen.getByText("Another")).toBeTruthy();
  ui.unmount();
  render(<View source="Reopened" />);
  expect(screen.getByText("Reopened")).toBeTruthy();
  expect(load).toHaveBeenCalledOnce();
});

it("rejects staging on a failed import and retries without exposing exception details", async () => {
  const load = vi
    .fn<() => Promise<typeof Text>>()
    .mockRejectedValueOnce(new Error("private chunk URL"))
    .mockResolvedValueOnce(Text);
  const View = deferredRenderer(load);
  const state = createPanelViewState();
  render(
    <PanelViewStateScope controller={state}>
      <View source="Private source" panelKey="preview.renderer" />
    </PanelViewStateScope>,
  );
  const failure = await screen.findByRole("alert");
  expect(failure.textContent).not.toContain("private chunk URL");
  await expect(state.waitReady(new AbortController().signal)).rejects.toThrow("error.generic");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Private source")).toBeTruthy();
  await state.waitReady(new AbortController().signal);
  expect(load).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(state.capture())).not.toContain("Private");
});
