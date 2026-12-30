/* global document */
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
            cards,
            scrollWidth: page.scrollWidth,
            clientWidth: page.clientWidth,
          };
        });
        assert.equal(geometry.cards.length, 2);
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
