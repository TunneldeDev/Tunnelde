/* global document, innerWidth, innerHeight */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/dialog-layout/index.html";
const evidenceRoot = process.env.TUNNELDE_DIALOG_SCREENSHOT_DIR;
let output;
let server;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
  output = await mkdtemp(join(root, ".tmp/dialog-layout-"));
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
    preview: { host: "127.0.0.1", strictPort: false },
  });
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) =>
      server.httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  }
  if (output) await rm(output, { recursive: true, force: true });
});

async function dialogGeometry(page) {
  return page.evaluate(() => {
    const rect = (node) => {
      const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    };
    const dialog = document.querySelector(".td-dialog");
    const head = document.querySelector(".td-dialog__head");
    const title = document.querySelector(".td-dialog__title");
    const close = head?.querySelector("button");
    const body = document.querySelector(".td-dialog__body");
    const foot = document.querySelector(".td-dialog__foot");
    if (!dialog || !head || !title || !close || !body) {
      throw new Error("dialog geometry unavailable");
    }
    return {
      viewport: { width: innerWidth, height: innerHeight },
      dialog: rect(dialog),
      head: rect(head),
      title: rect(title),
      close: rect(close),
      body: rect(body),
      foot: foot ? rect(foot) : null,
      footerButtons: foot
        ? [...foot.querySelectorAll("button")].map((button) => ({
            ...rect(button),
            scrollWidth: button.scrollWidth,
            clientWidth: button.clientWidth,
            label: button.querySelector(".td-btn__label")
              ? {
                  ...rect(button.querySelector(".td-btn__label")),
                  scrollWidth: button.querySelector(".td-btn__label").scrollWidth,
                  clientWidth: button.querySelector(".td-btn__label").clientWidth,
                }
              : null,
          }))
        : [],
      dialogScrollWidth: dialog.scrollWidth,
      dialogClientWidth: dialog.clientWidth,
      bodyScrollWidth: body.scrollWidth,
      bodyClientWidth: body.clientWidth,
      bodyScrollHeight: body.scrollHeight,
      bodyClientHeight: body.clientHeight,
      titleScrollWidth: title.scrollWidth,
      titleClientWidth: title.clientWidth,
    };
  });
}

function assertBounds(g, label) {
  const message = `${label}\n${JSON.stringify(g)}`;
  assert.ok(g.dialog.x >= 0 && g.dialog.right <= g.viewport.width, message);
  assert.ok(g.dialog.y >= 0 && g.dialog.bottom <= g.viewport.height, message);
  assert.ok(g.dialog.x >= 24 && g.viewport.width - g.dialog.right >= 24, message);
  assert.ok(Math.abs(g.dialog.x - (g.viewport.width - g.dialog.right)) <= 1, message);
  assert.ok(g.dialogScrollWidth <= g.dialogClientWidth + 1, message);
  assert.ok(g.title.x >= g.head.x && g.title.right <= g.close.x - 4, message);
  assert.ok(g.titleScrollWidth <= g.titleClientWidth + 1, message);
  assert.ok(g.close.width >= 22 && g.close.height >= 22, message);
  if (g.foot) {
    for (const button of g.footerButtons) {
      assert.ok(button.x >= g.foot.x && button.right <= g.foot.right, message);
      assert.ok(button.y >= g.foot.y && button.bottom <= g.foot.bottom, message);
      assert.ok(button.scrollWidth <= button.clientWidth + 1, message);
      if (button.label) {
        assert.ok(button.label.x >= button.x && button.label.right <= button.right, message);
        assert.ok(button.label.scrollWidth <= button.label.clientWidth + 1, message);
      }
    }
  }
}

async function capture(page, name) {
  if (evidenceRoot) {
    await page.screenshot({
      path: join(evidenceRoot, `${name}.png`),
      animations: "disabled",
    });
  }
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 360, height: 640 },
  { width: 640, height: 360 },
  { width: 320, height: 640 },
]) {
  for (const theme of ["dark", "light"]) {
    test(`confirm dialog layout ${viewport.width}x${viewport.height} ${theme}`, async () => {
      const browser = await chromium.launch();
      const page = await browser.newPage({ viewport });
      try {
        await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await page.getByRole("button", { name: "Open confirm dialog" }).click();
        await page.getByRole("dialog").waitFor();
        await page.getByRole("dialog").evaluate(async (node) =>
          Promise.all(node.getAnimations().map((animation) => animation.finished)),
        );
        await capture(page, `confirm-${viewport.width}x${viewport.height}-${theme}`);
        assertBounds(
          await dialogGeometry(page),
          `confirm ${viewport.width}x${viewport.height} ${theme}`,
        );
      } finally {
        await page.close();
        await browser.close();
      }
    });
  }
}

test("tall dialog keeps body independently scrollable and footer usable", async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  try {
    await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await page.getByRole("button", { name: "Open tall dialog" }).click();
    await page.getByRole("dialog").waitFor();
    await page.getByRole("dialog").evaluate(async (node) =>
      Promise.all(node.getAnimations().map((animation) => animation.finished)),
    );
    await capture(page, "tall-640x360-dark");
    const g = await dialogGeometry(page);
    assertBounds(g, "tall 640x360 dark");
    assert.ok(g.bodyScrollHeight > g.bodyClientHeight + 1, JSON.stringify(g));
    await page
      .locator(".td-dialog__foot")
      .getByRole("button", { name: "Arrêter l'arborescence des processus" })
      .click();
    assert.equal(await page.getByRole("dialog").count(), 1);
  } finally {
    await page.close();
    await browser.close();
  }
});

test("file conflict actions and long paths fit at narrow widths in either theme", async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 320, height: 560 } });
  try {
    await page.goto(`${server.resolvedUrls.local[0]}${scene}?file-conflict`);
    const opener = page.getByRole("button", { name: "Open file conflict" });
    const dialog = page.getByRole("dialog", { name: "Elemente mit demselben Namen" });
    const cancel = dialog.getByRole("button", { name: "Abbrechen" });
    const skip = dialog.getByRole("button", {
      name: "Gleichnamige Elemente überspringen und fortfahren",
    });
    const replace = dialog.getByRole("button", { name: "Ersetzen" });
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await opener.click();
      await dialog.waitFor();
      await dialog.evaluate(async (node) =>
        Promise.all(node.getAnimations().map((animation) => animation.finished)),
      );
      const geometry = await dialogGeometry(page);
      assertBounds(geometry, `file conflict 320x560 ${theme}`);
      assert.ok(geometry.bodyScrollWidth <= geometry.bodyClientWidth + 1);
      assert.ok(geometry.bodyScrollHeight > geometry.bodyClientHeight);
      assert.equal(geometry.footerButtons.length, 3);
      await capture(page, `file-conflict-320x560-${theme}`);
      assert.equal(await cancel.evaluate((node) => node === document.activeElement), true);
      await cancel.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await opener.evaluate((node) => node === document.activeElement), true);
      assert.equal(await page.getByRole("status").textContent(), "");
    }
    await opener.click();
    await skip.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("status").textContent(), "skip");
    await opener.click();
    await replace.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("status").textContent(), "replace");
  } finally {
    await page.close();
    await browser.close();
  }
});
