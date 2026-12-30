/* global document, innerWidth, innerHeight, window */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

function anchored(button) {
  const step = document.querySelector(".tour-step");
  const ring = document.querySelector(".tour-spotlight")?.getBoundingClientRect();
  if (!step || !button || !ring || !step.contains(document.activeElement)) return false;
  const target = button.getBoundingClientRect();
  const port = button.closest(".settings__body")?.getBoundingClientRect();
  const contains = (box) =>
    box.left <= target.left &&
    box.top <= target.top &&
    box.right >= target.right &&
    box.bottom >= target.bottom;
  const card = step.getBoundingClientRect();
  const onScreen =
    card.left >= 0 && card.top >= 0 && card.right <= innerWidth && card.bottom <= innerHeight;
  const outside =
    card.right <= ring.left ||
    ring.right <= card.left ||
    card.bottom <= ring.top ||
    ring.bottom <= card.top;
  return (
    onScreen &&
    outside &&
    button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !button.disabled &&
    button.contains(
      document.elementFromPoint(target.x + target.width / 2, target.y + target.height / 2),
    ) &&
    contains({ left: 0, top: 0, right: innerWidth, bottom: innerHeight }) &&
    contains(ring) &&
    (!port || contains(port))
  );
}

async function checkAnchor(page, button, viewport) {
  // Measure before Playwright can scroll the button into view for a click.
  await page.waitForFunction(anchored, await button.elementHandle());
  await page.setViewportSize(viewport);
  await page.waitForFunction(anchored, await button.elementHandle());
}

export async function checkTour(scene, root, verify) {
  const browser = await chromium.launch();
  try {
    for (const locale of ["en-US", "zh-CN"]) {
      const messages = JSON.parse(await readFile(join(root, "src/i18n", locale + ".json"), "utf8"));
      const page = await browser.newPage({ viewport: { width: 1280, height: 780 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.setDefaultTimeout(10_000);
      await page.goto(scene + "?guide&locale=" + locale);
      await verify(page, messages, locale);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

export async function checkQuickConnect(page, { tour }) {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole("button", { name: tour.title, exact: true }).click();
  await page.getByRole("dialog", { name: tour.title }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: tour.title }).waitFor({ state: "detached" });
  await page.setViewportSize({ width: 1280, height: 780 });
  const opener = page.getByRole("button", { name: "Open command palette", exact: true });
  // Repeat after the lazy import has resolved. Both dialogs can then change in one commit.
  for (let pass = 0; pass < 2; pass++) {
    await opener.click();
    const command = page.locator(".td-palette input");
    await command.fill(">" + tour.title);
    await command.press("Enter");
    const search = page.getByRole("combobox", { name: tour.search });
    await search.fill(tour.steps.quickConnect.title);
    await search.press("Enter");
    await checkAnchor(
      page,
      page.locator('[data-tour="quick-connect"]'),
      pass === 0 ? { width: 960, height: 620 } : { width: 1200, height: 720 },
    );
    if (pass === 0) await page.keyboard.press("Escape");
    else await page.getByRole("button", { name: tour.returnToPage, exact: true }).click();
    await page.waitForFunction(
      (button) => button === document.activeElement,
      await opener.elementHandle(),
    );
    assert.equal(await page.getByRole("dialog").count(), 0);
  }
}

export async function checkClientStep(page, { tour, connectionClients }, locale) {
  await page.getByRole("button", { name: tour.title, exact: true }).click();
  const title = tour.steps.clients.title;
  if (locale === "zh-CN") {
    await page.getByRole("button", { name: tour.chapters.desktop }).click();
    await page.getByRole("button", { name: title }).click();
  } else {
    const search = page.getByRole("combobox", { name: tour.search });
    await search.fill(title);
    await search.press("Enter");
  }
  const step = page.locator(".tour-step");
  await step.getByRole("heading", { name: title }).waitFor();
  const choose = page
    .locator(".settings__body .settings-client")
    .first()
    .getByRole("button", { name: connectionClients.choose, exact: true });
  await checkAnchor(page, choose, { width: 960, height: 620 });
  const back = step.getByRole("button", { name: tour.returnToPage, exact: true });
  assert.ok(
    await back.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }),
    "Returning to the original page requires no scrolling",
  );

  const calls = () => page.evaluate(() => window.clientCalls);
  const expected = await calls();
  assert.ok(
    expected.every((call) => call.endsWith(":detect")),
    "Only automatic detection ran",
  );
  await page.mouse.click(2, 2);
  assert.ok(await step.isVisible(), "A click outside the spotlight keeps the tour open");
  assert.ok(await step.evaluate((node) => node.contains(document.activeElement)));
  assert.deepEqual(await calls(), expected);
  if (locale === "zh-CN") {
    await choose.click();
    await page.locator(".settings-client button:enabled").first().waitFor();
    expected.push("vnc:choose");
    assert.deepEqual(await calls(), expected);
    assert.ok(await step.isVisible(), "Choosing a client keeps the tour open");
    await page.locator(".tour-step > .td-dialog__head button").click();
  } else {
    await page.keyboard.press("Escape");
  }
  await step.waitFor({ state: "detached" });
  assert.equal(await page.getByLabel("Active page").textContent(), "page:settings");
  await page.waitForFunction(() => {
    const focused = document.activeElement;
    if (!focused.matches(".settings-client button:enabled")) return false;
    const { x, y, width, height } = focused.getBoundingClientRect();
    return focused.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
  assert.deepEqual(await calls(), expected);
}
