import { readStylesheet } from "../../../support/readStylesheet";

const appCss = readStylesheet("src/styles/app.css");

function rule(selector: string): string | undefined {
  return appCss.match(
    new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`, "s"),
  )?.[1];
}

it("keeps menu labels on one line while reserving space for shortcuts", () => {
  expect(rule(".td-menu__item")).toMatch(/white-space:\s*nowrap;/);
  expect(rule(".td-menu__item-label")).toMatch(/flex:\s*1;/);
  expect(rule(".td-menu__item-label")).toMatch(/min-width:\s*0;/);
  expect(rule(".td-menu__shortcut")).toMatch(/flex:\s*0 0 auto;/);
  expect(rule(".activitybar-settings-menu")).toMatch(/width:\s*232px;/);
});
