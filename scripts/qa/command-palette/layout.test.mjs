/* global document, innerWidth, innerHeight */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/command-palette/index.html";
let output;
let server;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/command-palette-"));
  const main = await readFile(join(root, "src/main.tsx"), "utf8");
  const styles = main.match(/^import "[^"\n]+\.css";/gm);
  assert.ok(styles?.length, "Load the actual application stylesheet entry points");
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
    build: {
      outDir: output,
      rollupOptions: { input: join(root, scene) },
    },
  });
  server = await preview({
    root,
    logLevel: "error",
    build: { outDir: output },
    preview: { port: 0 },
  });
});

after(async () => {
  if (server)
    await new Promise((resolve, reject) =>
      server.httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  if (output) await rm(output, { recursive: true, force: true });
});

async function assertLayout(page, label) {
  const geometry = await page.evaluate(() => {
    const palette = document.querySelector(".td-palette");
    const field = document.querySelector(".td-palette__input");
    const input = document.querySelector('input[role="combobox"]');
    const list = document.querySelector(".td-palette__list");
    const rect = (node) => {
      const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    };
    return {
      palette: rect(palette),
      field: rect(field),
      input: rect(input),
      list: rect(list),
      controls: [...field.querySelectorAll(":scope > button")].map(rect),
      viewport: { width: innerWidth, height: innerHeight },
      scrollWidth: palette.scrollWidth,
      clientWidth: palette.clientWidth,
    };
  });
  const { palette, field, input, list, controls, viewport } = geometry;
  const message = `${label}\n${JSON.stringify(geometry)}`;
  assert.ok(Math.abs(field.height - 40) <= 1, `Search row keeps its 40px height. ${message}`);
  assert.ok(palette.x >= 0 && palette.right <= viewport.width, message);
  assert.ok(palette.y >= 0 && palette.bottom <= viewport.height, message);
  assert.ok(field.x >= palette.x && field.right <= palette.right, message);
  assert.ok(input.width > 20 && input.x >= field.x && input.right <= field.right, message);
  assert.ok(input.y >= field.y && input.bottom <= field.bottom, message);
  assert.ok(list.y >= field.bottom && list.bottom <= palette.bottom + 1, message);
  assert.ok(geometry.scrollWidth <= geometry.clientWidth + 1, message);
  for (const control of controls) {
    assert.ok(
      control.width > 0 && control.x >= input.right && control.right <= field.right,
      message,
    );
    assert.ok(control.y >= field.y && control.bottom <= field.bottom, message);
  }
}

test("command palette keeps typed input bounded with production styles and keyboard behavior", async () => {
  const browser = await chromium.launch();
  try {
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 360, height: 640 },
      { width: 640, height: 360 },
    ]) {
      for (const theme of ["dark", "light"]) {
        const page = await browser.newPage({ viewport });
        page.setDefaultTimeout(10_000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await page.getByRole("button", { name: "Open command palette", exact: true }).click();
        const input = page.getByRole("combobox");
        await input.waitFor();
        // Let the production entrance animation finish before comparing bounds.
        await page.getByRole("dialog").evaluate(async (node) => {
          await Promise.all(node.getAnimations().map((animation) => animation.finished));
        });
        for (const query of [
          ">settings",
          ">h",
          ">zzzz-no-matching-command",
          ">" + "h".repeat(4095),
          "h",
          "% hello",
          "@ host",
          ">welcome",
        ]) {
          await input.fill(query.slice(0, -1));
          await input.pressSequentially(query.slice(-1));
          assert.equal(await input.inputValue(), query);
          assert.equal(await input.evaluate((node) => node === document.activeElement), true);
          await assertLayout(
            page,
            `chromium ${viewport.width}x${viewport.height} ${theme} ${query.slice(0, 40)}`,
          );
          if (query === ">settings") {
            assert.ok(
              await page.getByRole("option", { name: "Settings Preferences", exact: true }).count(),
            );
          }
          if (query === ">zzzz-no-matching-command") {
            assert.equal(await page.locator(".td-palette__list [role=option]").count(), 0);
          }
          if (query === ">h") {
            const selected = await input.getAttribute("aria-activedescendant");
            await input.press("ArrowDown");
            assert.notEqual(await input.getAttribute("aria-activedescendant"), selected);
          }
        }
        await page.getByRole("button", { name: "Clear search", exact: true }).click();
        assert.equal(await input.inputValue(), "");
        await assertLayout(page, "cleared search");
        await input.fill(">welcome");
        await input.press("ArrowDown");
        assert.ok(await page.getByRole("option", { selected: true }).count());
        await input.press("Enter");
        assert.equal(await page.getByRole("dialog").count(), 0);
        assert.equal(await page.getByLabel("Active page").textContent(), "page:welcome");
        assert.equal(
          await page
            .getByRole("button", { name: "Open command palette", exact: true })
            .evaluate((node) => node === document.activeElement),
          true,
        );
        await page.getByRole("button", { name: "Open command palette", exact: true }).click();
        await page.getByRole("combobox").fill(">settings");
        await page.getByRole("combobox").press("Escape");
        assert.equal(await page.getByRole("dialog").count(), 0);
        assert.deepEqual(errors, []);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
