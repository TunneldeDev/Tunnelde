/* global document, innerWidth, innerHeight */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

function anchored() {
  const step = document.querySelector(".tour-step");
  const ring = document.querySelector(".tour-spotlight")?.getBoundingClientRect();
  const target = document.querySelector('[data-tour="quick-connect"]')?.getBoundingClientRect();
  if (!step || !target || !ring || !step.contains(document.activeElement)) return false;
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
    ring.left <= target.left &&
    ring.top <= target.top &&
    ring.right >= target.right &&
    ring.bottom >= target.bottom
  );
}

export async function checkTour(scene, root) {
  const browser = await chromium.launch();
  try {
    for (const locale of ["en-US", "zh-CN"]) {
      const { tour } = JSON.parse(await readFile(join(root, "src/i18n", locale + ".json"), "utf8"));
      const page = await browser.newPage({ viewport: { width: 1280, height: 780 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.setDefaultTimeout(10_000);
      await page.goto(scene + "?guide&keyboard&locale=" + locale);
      await page.addStyleTag({
        content: ".td-toasts, .td-toast { pointer-events: none !important; }",
      });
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
        await page.waitForFunction(anchored);
        await page.setViewportSize(
          pass === 0 ? { width: 960, height: 620 } : { width: 1200, height: 720 },
        );
        await page.waitForFunction(anchored);
        await page.keyboard.press("Escape");
        await page.waitForFunction(
          (button) => button === document.activeElement,
          await opener.elementHandle(),
        );
        assert.equal(await page.getByRole("dialog").count(), 0);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
