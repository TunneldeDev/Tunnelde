/* global document, window */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/sftp-drop/index.html";
let output;
let server;
let browser;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/sftp-drop-"));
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
  browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
});

after(async () => {
  await browser?.close();
  if (server)
    await new Promise((resolve, reject) =>
      server.httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  if (output) await rm(output, { recursive: true, force: true });
});

const body = '[data-column-path="/srv/app"]';
async function startDrag(page) {
  await page.locator('[data-path="/work/notes.txt"]').hover({ position: { x: 40, y: 12 } });
  await page.mouse.down();
}

for (const columns of [false, true]) {
  test(`current directory spans the scrolled ${columns ? "ancestor column" : "details list"} while targeting a folder`, async () => {
    const page = await browser.newPage({ viewport: { width: columns ? 830 : 1080, height: 540 } });
    page.setDefaultTimeout(10000);
    try {
      await page.goto(
        server.resolvedUrls.local[0] + scene + (columns ? "?columns&theme=dark" : "?zh"),
      );
      await page
        .locator(body + " .sftp-row")
        .first()
        .waitFor();
      if (columns) {
        await page
          .locator(body + " .sftp-row")
          .first()
          .click();
        await page.locator(".sftp-miller__column .sftp-pane__empty").waitFor();
      }
      const list = page.locator(body);
      const rowHeight = await list
        .locator(".sftp-row")
        .first()
        .evaluate((row) => row.offsetHeight);
      await list.evaluate(
        (node, { columns, rowHeight }) => {
          const outer = node.closest(".sftp-miller, .sftp-pane__scroll");
          outer.scrollLeft = 52;
          (columns ? node : outer).scrollTop = rowHeight * 100;
        },
        { columns, rowHeight },
      );
      await list.locator('[data-path="/srv/app/project-105"]').waitFor();
      const rect = await list.evaluate((node, columns) => {
        const outer = node.closest(".sftp-miller, .sftp-pane__scroll");
        const scroll = columns ? node : outer;
        const bounds = scroll.getBoundingClientRect();
        const clip = outer.getBoundingClientRect();
        const left = Math.max(clip.left, bounds.left);
        const right = Math.min(clip.left + outer.clientWidth, bounds.left + scroll.clientWidth);
        const top = columns
          ? bounds.top
          : outer.querySelector(".sftp-columns").getBoundingClientRect().bottom;
        return {
          left,
          right,
          top,
          bottom: bounds.top + scroll.clientHeight,
          x: outer.scrollLeft,
          y: scroll.scrollTop,
        };
      }, columns);
      assert.ok(rect.x > 0 && rect.y > rect.bottom - rect.top);
      const { left, right, top, bottom } = rect;
      const divider = left + ((right - left) * 2) / 3;
      await startDrag(page);
      await page.mouse.move(left + 32, top + 90);
      const status = page.locator('[data-pane="b"] .sftp-drop-path');
      const previous = await status.innerText();
      assert.match(previous, /\/srv\/app\/project-\d+/);
      const overlay = page.locator(".sftp-drop-current");
      const checkBounds = async () => {
        const box = await overlay.boundingBox();
        assert.ok(box);
        assert.ok(
          Math.abs(box.y - top) < 1 && Math.abs(box.y + box.height - bottom) < 1,
          JSON.stringify(box),
        );
        assert.ok(
          Math.abs(box.x - divider) < 1 && Math.abs(box.x + box.width - right) < 1,
          JSON.stringify(box),
        );
      };
      await checkBounds();
      const folder = await page.locator(".sftp-drop-folder").boundingBox();
      assert.ok(
        folder && Math.abs(folder.x - left) < 1 && Math.abs(folder.x + folder.width - divider) < 1,
      );
      assert.ok(folder.y < top + 90 && folder.y + folder.height > top + 90);
      const icon = await overlay.locator("svg").boundingBox();
      assert.ok(icon && icon.y > top && icon.y + icon.height < bottom);

      // Scroll a whole window without moving the pointer. The folder must
      // change, but the current directory stays in the same place.
      await list.evaluate(
        (node, { columns, rowHeight }) => {
          (columns ? node : node.closest(".sftp-pane__scroll")).scrollTop += rowHeight * 50;
        },
        { columns, rowHeight },
      );
      await page.waitForFunction(
        ({ x, y, previous }) => {
          const path = document.elementFromPoint(x, y)?.closest("[data-path]")?.dataset.path;
          return (
            path &&
            path !== previous &&
            document.querySelector('[data-pane="b"] .sftp-drop-path')?.textContent === path
          );
        },
        { x: left + 32, y: top + 90, previous },
      );
      await checkBounds();
      // Enter the vertical scrollbar, then return near the top of the list.
      await page.mouse.move(right + 3, top + 40);
      await overlay.waitFor({ state: "detached" });
      await page.mouse.move(right - 10, top + 5);
      await page.locator(".sftp-drop-current.is-active").waitFor();
      await page.mouse.move(right - 10, bottom - 10);
      await checkBounds();
      assert.equal(await status.innerText(), "/srv/app");
      await page.mouse.up();
      await page.waitForFunction(() => document.body.dataset.destination === "/srv/app/notes.txt");
      assert.equal(await overlay.count(), 0);
    } finally {
      await page.close();
    }
  });
}

test("a disabled current folder stays visible beside an eligible sibling", async () => {
  const page = await browser.newPage({ viewport: { width: 1480, height: 510 } });
  try {
    await page.goto(server.resolvedUrls.local[0] + scene + "?zh&tree&theme=dark");
    const list = page.locator(body);
    await list.locator('[data-path="/srv/app/project-0"]').hover({ position: { x: 30, y: 12 } });
    await page.mouse.down();
    await list.locator('[data-path="/srv/app/project-3"]').hover({ position: { x: 45, y: 12 } });
    assert.equal(await page.locator(".sftp-drop-folder").getAttribute("data-effect"), "move");
    const current = page.locator(".sftp-drop-current");
    assert.equal(await current.getAttribute("data-effect"), "none");
    assert.ok(await current.locator("svg").isVisible());
    const rect = await current.boundingBox();
    await page.mouse.move(rect.x + 10, rect.y + 30);
    await page.locator('[data-pane="b"] .sftp-pane__foot[data-drop-effect="none"]').waitFor();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await current.waitFor({ state: "detached" });
  } finally {
    await page.close();
  }
});

test("external drops on a file or blank space target the whole scrolled list width", async () => {
  const page = await browser.newPage({ viewport: { width: 790, height: 520 } });
  try {
    await page.goto(server.resolvedUrls.local[0] + scene + "?short");
    await page.locator(body + " .sftp-row").waitFor();
    const { left, right, fileY, blankY } = await page.locator(body).evaluate((node) => {
      const scroll = node.closest(".sftp-pane__scroll");
      scroll.scrollLeft = scroll.scrollWidth;
      if (!scroll.scrollLeft) throw new Error("Expected horizontal overflow");
      const rect = scroll.getBoundingClientRect();
      const left = rect.left;
      return {
        left,
        right: left + scroll.clientWidth,
        fileY: node.querySelector(".sftp-row").getBoundingClientRect().top + 10,
        blankY: rect.top + scroll.clientHeight - 30,
      };
    });
    for (const [x, y] of [
      [left + 12, fileY],
      [left + 12, blankY],
      [right - 10, blankY],
    ]) {
      await page.evaluate(
        ({ x, y }) => {
          delete document.body.dataset.destination;
          window.nativeHover({ x, y, paths: ["/work/notes.txt"] });
        },
        { x, y },
      );
      await page.locator(".sftp-drop-current.is-active").waitFor();
      await page.evaluate(({ x, y }) => window.nativeDrop(["/work/notes.txt"], x, y), { x, y });
      await page.waitForFunction(() => document.body.dataset.destination === "/srv/app/notes.txt");
    }
  } finally {
    await page.close();
  }
});
