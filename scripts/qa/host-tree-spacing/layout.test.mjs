/* global document */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/host-tree-spacing/index.html";
let output;
let server;
let browser;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/host-tree-spacing-"));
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

for (const width of [320, 560]) {
  for (const theme of ["light", "dark"]) {
    test(`folder spacing at ${width}px in ${theme}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 680 } });
      page.setDefaultTimeout(5000);
      try {
        await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        const sections = page.locator('.tree-section:has(> [role="group"] > .group-row)');
        await sections.last().waitFor();
        for (const density of ["comfortable", "compact"]) {
          await page.evaluate(
            (value) => (document.documentElement.dataset.density = value),
            density,
          );
          const gaps = await sections.evaluateAll((nodes) =>
            nodes
              .slice(1)
              .map(
                (node, index) =>
                  node.getBoundingClientRect().top - nodes[index].getBoundingClientRect().bottom,
              ),
          );
          assert.equal(gaps.length, 1);
          assert.ok(
            gaps.every((gap) => gap >= 0 && gap <= 1),
            JSON.stringify(gaps),
          );
          assert.ok(
            await page
              .locator(".sidebar__body")
              .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
          );
        }
        for (const section of await sections.all())
          await section.locator(':scope > [role="group"] > .group-row').click();
        const rows = page.locator(".group-row");
        assert.equal(await rows.count(), 2);
        const geometry = await rows.evaluateAll((nodes) =>
          nodes.map((node) => {
            const { top, bottom, height } = node.getBoundingClientRect();
            return { top, bottom, height };
          }),
        );
        assert.ok(geometry[1].top - geometry[0].bottom <= 1);
        assert.ok(geometry.every((row) => row.height >= 26));
        if (process.env.TUNNELDE_HOST_TREE_SCREENSHOT_DIR) {
          await mkdir(process.env.TUNNELDE_HOST_TREE_SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: join(process.env.TUNNELDE_HOST_TREE_SCREENSHOT_DIR, `${width}-${theme}.png`),
          });
        }
        await rows.first().press("ArrowRight");
        assert.equal(await page.locator(".group-row").count(), 3);
        assert.equal(await rows.first().getAttribute("aria-expanded"), "true");
      } finally {
        await page.close();
      }
    });
  }
}
