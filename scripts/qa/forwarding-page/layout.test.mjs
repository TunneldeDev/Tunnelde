/* global document, getComputedStyle */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/forwarding-page/index.html";
let output;
let server;
let browser;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/forwarding-page-"));
  const main = await readFile(join(root, "src/main.tsx"), "utf8");
  const styles = main.match(/^import "[^"\n]+\.css";/gm);
  assert.ok(styles?.length);
  await build({
    root,
    logLevel: "error",
    plugins: [
      {
        name: "production-styles",
        resolveId: (id) => (id === "virtual:production-styles" ? "\0production-styles" : undefined),
        load: (id) => (id === "\0production-styles" ? styles.join("\n") : undefined),
      },
    ],
    build: { outDir: output, rollupOptions: { input: join(root, scene) } },
  });
  server = await preview({
    root,
    logLevel: "error",
    build: { outDir: output },
    preview: { host: "127.0.0.1", port: 0 },
  });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (server)
    await new Promise((resolve, reject) =>
      server.httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  if (output) await rm(output, { recursive: true, force: true });
});

for (const width of [1280, 480, 320]) {
  for (const theme of ["light", "dark"]) {
    test(`forwarding page spacing and scrolling at ${width}px in ${theme}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 360 } });
      try {
        await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await page.locator(".forwarding-host-page > .card").last().waitFor();
        await page
          .locator(".forwarding-host-page")
          .evaluate(async (node) =>
            Promise.all(node.getAnimations().map((animation) => animation.finished)),
          );
        const geometry = await page.evaluate(() => {
          const page = document.querySelector(".forwarding-host-page");
          const bounds = page.getBoundingClientRect();
          const cards = [...page.querySelectorAll(":scope > .card")].map((node) => {
            const { left, right, top, bottom, height } = node.getBoundingClientRect();
            return { left, right, top, bottom, height };
          });
          return {
            left: bounds.left,
            right: bounds.right,
            top: bounds.top,
            paddingTop: parseFloat(getComputedStyle(page).paddingTop),
            cards,
            scrollWidth: page.scrollWidth,
            clientWidth: page.clientWidth,
          };
        });
        assert.equal(geometry.cards.length, 2);
        assert.ok(Math.abs(geometry.cards[0].top - geometry.top - geometry.paddingTop) < 2);
        assert.equal(await page.getByRole("button", { name: "All forwarding hosts" }).count(), 0);
        await page.getByRole("button", { name: "More · Production SSH forwarding host" }).click();
        await page.getByRole("menuitem", { name: "Edit" }).waitFor();
        await page.keyboard.press("Escape");
        assert.ok(geometry.cards[0].left - geometry.left >= 12);
        assert.ok(geometry.right - geometry.cards[0].right >= 12);
        assert.ok(geometry.cards[1].top - geometry.cards[0].bottom >= 12);
        assert.ok(geometry.cards.every((card) => card.height >= 100));
        assert.ok(geometry.scrollWidth <= geometry.clientWidth + 1);
        await page.getByRole("button", { name: "Add forward", exact: true }).click();
        await page.locator(".forward-editor").waitFor();
        assert.ok(
          await page
            .locator(".forwarding-host-page")
            .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        );
        await page.locator(".forwarding-host-page > .card").last().scrollIntoViewIfNeeded();
        assert.ok(
          await page.locator(".forwarding-host-page").evaluate((node) => node.scrollTop > 0),
        );
        if (process.env.TUNNELDE_FORWARDING_SCREENSHOT_DIR) {
          await mkdir(process.env.TUNNELDE_FORWARDING_SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: join(process.env.TUNNELDE_FORWARDING_SCREENSHOT_DIR, `${width}-${theme}.png`),
          });
        }
      } finally {
        await page.close();
      }
    });
  }
}

for (const [width, theme] of [
  [418, "dark"],
  [300, "light"],
  [220, "dark"],
]) {
  test(`forwarding sidebar tree, toolbar and columns at ${width}px in ${theme}`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 705 } });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${server.resolvedUrls.local[0]}${scene}?sidebar`);
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      const search = page.getByRole("combobox", { name: "Search hosts" });
      const header = page.locator(".workbench-panel__head");
      const row = page.locator('[data-forwarding-host-id="web"]');
      const host = page.getByRole("button", { name: "Database", exact: true });
      await host.waitFor();
      await header.getByRole("button", { name: "Start forwarding for all hosts" }).waitFor();
      assert.equal(await header.locator(".td-btn").count(), 0);
      const importTrigger = header.locator('[data-tour="import-forward"]');
      await importTrigger.waitFor();
      await header
        .getByRole("button", { name: width < 300 ? "Add host" : "New group", exact: true })
        .waitFor();
      const geometry = await page.evaluate(() => {
        const row = document.querySelector('[data-forwarding-host-id="web"]');
        const header = document.querySelector(".workbench-panel__head");
        const body = document.querySelector(".forwarding-panel .sidebar__body");
        const label = row.querySelector(".host-row__name").getBoundingClientRect();
        const meta = row.querySelector(".host-row__fields").getBoundingClientRect();
        const guides = document.querySelector(".host-tree__children");
        return {
          overflow: [header, body, ...body.querySelectorAll(".group-row,.host-row")].some(
            (node) => node.scrollWidth > node.clientWidth + 1,
          ),
          guide: getComputedStyle(guides, "::before").width,
          lines: meta.top >= label.bottom - 1,
          children: [...header.querySelectorAll("button")].map(
            (node) => node.getBoundingClientRect().right,
          ),
        };
      });
      assert.ok(!geometry.overflow);
      assert.ok(geometry.lines);
      assert.ok(parseFloat(geometry.guide) > 0);
      assert.ok(geometry.children.every((right) => right <= width + 1));
      assert.match(await row.innerText(), /192|edge\.example/);
      assert.match(await row.innerText(), /SSH/);
      assert.match(await row.innerText(), /ops/);
      await page.locator(".group-row").first().click();
      await host.waitFor({ state: "hidden" });
      await search.fill("@group:storage @port:5003");
      await host.waitFor();
      assert.equal(await page.locator("[data-forwarding-host-id]").count(), 1);
      await header.getByRole("button", { name: "Start forwarding for filtered hosts" }).waitFor();
      await search.fill("");
      assert.equal(await host.count(), 0);
      await page.locator(".group-row").first().press("ArrowRight");
      await host.waitFor();
      await host.press("ArrowUp");
      assert.equal(await page.locator(".group-row:focus .group-row__name").innerText(), "Storage");
      await row.getByRole("button", { name: "Stop forwarding for Edge gateway" }).click();
      await page.getByRole("dialog").waitFor();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(await row.locator("[aria-current]").count(), 0);
      await row.locator(".forwarding-panel__host-button").click();
      await row.locator('[aria-current="page"]').waitFor();
      await header.getByRole("button", { name: "Columns", exact: true }).click();
      await page.getByRole("menuitemradio", { name: "Table view" }).click();
      await page.getByRole("treegrid").waitFor();
      const nameWidth = await row
        .locator(".host-row__name")
        .evaluate((node) => node.getBoundingClientRect().width);
      assert.ok(nameWidth >= 78, `only ${nameWidth}px left for host name`);
      await page.getByRole("columnheader").first().locator("button").click();
      assert.equal(
        await page.getByRole("columnheader").first().getAttribute("aria-sort"),
        "ascending",
      );
      await page.reload();
      await page.getByRole("treegrid").waitFor();
      assert.equal(
        await page.getByRole("columnheader").first().getAttribute("aria-sort"),
        "ascending",
      );
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}
