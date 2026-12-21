import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { ServerOverviewGrid, readServerLayout } from "@/features/hosts/overview/ServerOverviewGrid";
import type { ServerRow } from "@/features/hosts/overview/serverBatch";
import { readStylesheet } from "../../../support/readStylesheet";

const key = "tunnelde.panels.server-overview.layout";
const rows = ["a", "b"].map(
  (id) =>
    ({ host: { id, name: id }, revision: id, sessions: [], busy: null }) as unknown as ServerRow,
);
const ids = () =>
  [...document.querySelectorAll<HTMLElement>("[data-widget]")].map(
    (element) => element.dataset.widget,
  );
beforeEach(() => localStorage.clear());

it("persists overview order and dimensions without replacing live card content", () => {
  const props = {
    rows,
    visible: new Set(["a", "b"]),
    children: (row: ServerRow) => <span data-testid={row.host.id}>live reading</span>,
  };
  const view = render(<ServerOverviewGrid {...props} />);
  const content = screen.getByTestId("a");
  fireEvent.click(screen.getByRole("button", { name: "Edit layout" }));
  fireEvent.click(screen.getByRole("button", { name: "Move a later" }));
  expect(ids()).toEqual(["b", "a"]);
  expect(screen.getByTestId("a")).toBe(content);
  const card = content.closest<HTMLElement>("[data-widget]")!;
  vi.spyOn(card, "getBoundingClientRect").mockReturnValue({ width: 400, height: 300 } as DOMRect);
  fireEvent.keyDown(screen.getByRole("button", { name: /Resize a/ }), { key: "ArrowDown" });
  expect(JSON.parse(localStorage.getItem(key)!).widgets[1]).toMatchObject({ id: "a", height: 340 });
  view.unmount();
  render(<ServerOverviewGrid {...props} />);
  expect(ids()).toEqual(["b", "a"]);
  expect(
    screen
      .getByTestId("a")
      .closest<HTMLElement>("[data-widget]")!
      .style.getPropertyValue("--widget-height"),
  ).toBe("340px");
});

it("drops unknown and duplicate stored hosts, bounds sizes and includes newly saved hosts", () => {
  const raw = JSON.stringify({
    version: 1,
    widgets: [
      { id: "b", columns: 500, height: 1 },
      { id: "deleted", columns: 6 },
      { id: "b", columns: 4 },
    ],
  });
  expect(readServerLayout(raw, ["a", "b"])).toEqual([
    { id: "b", columns: 12, height: 280 },
    { id: "a", columns: 6, height: null },
  ]);
});

it("lets the overview body own wheel scrolling over monitor cards", () => {
  const css = readStylesheet("src/features/hosts/overview/serverOverview.css");
  const rule = css.match(/\.server-overview__dashboard \.monitor-widget__body\s*\{([^}]*)\}/s)?.[1];
  expect(rule).toMatch(/overflow:\s*visible;/);
  expect(rule).toMatch(/overscroll-behavior:\s*auto;/);
});
