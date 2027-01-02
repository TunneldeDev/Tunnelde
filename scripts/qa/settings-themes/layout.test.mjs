/* global document, getComputedStyle, innerWidth */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/settings-themes/index.html";
const longThemeName = "超长主题名称用于验证主题卡片在窄面板内正确截断";
let output;
let server;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/settings-themes-"));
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
  if (server)
    await new Promise((resolve, reject) =>
      server.httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  if (output) await rm(output, { recursive: true, force: true });
});

function contrast(first, second) {
  const luminance = (color) => {
    assert.match(color, /^rgb\(/, "Expected an opaque color");
    const [r, g, b] = color.match(/\d+/g).map((channel) => {
      const value = Number(channel) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test("the available update stands out from the installed version in both themes", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 840, height: 180 } });
    await page.goto(`${server.resolvedUrls.local[0]}${scene}?updates`);
    await page.addStyleTag({ content: "* { transition: none !important }" });
    const update = page.locator(".td-update-pill");
    const installed = page.getByText("v2.15.0-beta.7", { exact: true });
    for (const theme of ["dark", "light"]) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await page.mouse.move(0, 0);
      const background = (node) => getComputedStyle(node).backgroundColor;
      const color = (node) => getComputedStyle(node).color;
      const fill = await update.evaluate(background);
      const ink = await update.evaluate(color);
      assert.notEqual(fill, await installed.evaluate(background), `${theme} update background`);
      assert.ok(contrast(fill, await page.locator(".statusbar").evaluate(background)) >= 3);
      assert.ok(contrast(ink, fill) >= 4.5);
      assert.equal(await update.locator("svg").evaluate(color), ink);
      await update.hover();
      assert.equal(await update.evaluate(color), ink);
      assert.equal(await update.evaluate(background), fill);
      await installed.focus();
      await page.keyboard.press("Shift+Tab");
      assert.ok(await update.evaluate((node) => node.matches(":focus-visible")));
      assert.equal(await update.evaluate((node) => getComputedStyle(node).outlineColor), ink);
    }

    await page.evaluate(() => (document.documentElement.dataset.accent = "violet"));
    assert.equal(
      await update.evaluate((node) => getComputedStyle(node).backgroundColor),
      "rgb(123, 107, 240)",
    );
    assert.equal(await update.evaluate((node) => getComputedStyle(node).color), "rgb(16, 13, 36)");
  } finally {
    await browser.close();
  }
});

test("the update button and its preview inherit the exact theme accent until overridden", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 800 } });
    page.setDefaultTimeout(10000);
    await page.goto(`${server.resolvedUrls.local[0]}${scene}?updates&custom`);
    await page.addStyleTag({ content: "* { transition: none !important }" });
    const update = page.locator(".td-update-pill");
    const row = page.locator('[data-color-region="updateAvailable"]');
    const sample = row.locator(".settings-color-update");
    await page.locator(".settings-color-customize summary").click();
    const fill = (node) => getComputedStyle(node).backgroundColor;
    const verify = async (expected) => {
      await page.waitForFunction(
        (value) =>
          getComputedStyle(document.querySelector(".td-update-pill")).backgroundColor === value,
        expected,
      );
      const ink = await update.evaluate((node) => getComputedStyle(node).color);
      assert.equal(await update.evaluate(fill), expected);
      assert.equal(await sample.evaluate(fill), expected);
      assert.equal(await sample.evaluate((node) => getComputedStyle(node).color), ink);
      assert.ok(contrast(ink, expected) >= 4.5);
    };
    const blue = "rgb(0, 120, 212)";
    assert.equal(await page.locator(".statusbar").evaluate(fill), "rgb(24, 24, 24)");
    await verify(blue);
    assert.equal(await row.locator(".td-color-trigger").textContent(), "#0078D4");
    await row.locator(".td-color-trigger").click();
    await page.getByRole("dialog").getByRole("button", { name: "Apply" }).click();
    assert.ok(
      await row.locator("button").last().isDisabled(),
      "Untouched row still follows accent",
    );
    const edit = async (hex) => {
      await row.locator(".td-color-trigger").click();
      await page.getByRole("textbox", { name: "HEX" }).fill(hex);
    };
    await edit("#ffdc74");
    await verify("rgb(255, 220, 116)");
    await page.keyboard.press("Escape");
    await verify(blue);
    await edit("#482195");
    await page.getByRole("dialog").getByRole("button", { name: "Apply" }).click();
    await verify("rgb(72, 33, 149)");
    await row.locator("button").last().click();
    await verify(blue);
    await page.getByRole("button", { name: "Catppuccin Latte", exact: true }).click();
    await verify("rgb(136, 57, 239)");
  } finally {
    await browser.close();
  }
});

test("theme cards keep long plugin names inside their bounds", async () => {
  const browser = await chromium.launch();
  try {
    for (const viewport of [
      { width: 360, height: 640 },
      { width: 760, height: 720 },
      { width: 1400, height: 900 },
    ]) {
      for (const theme of ["dark", "light"]) {
        const page = await browser.newPage({ viewport });
        page.setDefaultTimeout(10_000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
        await page.addStyleTag({ content: "* { transition: none !important }" });
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await page.locator(".settings-theme-choice").first().waitFor();
        const fill = theme === "dark" ? "rgb(159, 181, 204)" : "rgb(82, 106, 129)";
        const foreground = theme === "dark" ? "rgb(8, 12, 20)" : "rgb(255, 255, 255)";
        const primary = page.getByRole("button", { name: "Apply", exact: true });
        const toggle = page.getByRole("switch", { name: "Preview" });
        const background = (node) => getComputedStyle(node).backgroundColor;
        assert.equal(await primary.evaluate(background), fill);
        assert.equal(await primary.evaluate((node) => getComputedStyle(node).color), foreground);
        assert.equal(await toggle.evaluate(background), fill);
        assert.equal(await toggle.locator(".td-switch__thumb").evaluate(background), foreground);
        const geometry = await page.locator(".settings-theme-choice").evaluateAll((cards) => {
          const rect = (node) => {
            const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
            return { x, y, width, height, right, bottom };
          };
          return {
            viewportWidth: innerWidth,
            cards: cards.map((card) => {
              const name = card.querySelector(".settings-theme-name");
              const text = name.querySelector("bdi");
              const cardStyle = getComputedStyle(card);
              const cardRect = rect(card);
              const nameRect = rect(name);
              const textRect = rect(text);
              return {
                label: text.textContent,
                title: text.getAttribute("title"),
                card: cardRect,
                name: nameRect,
                text: textRect,
                cardClientWidth: card.clientWidth,
                cardScrollWidth: card.scrollWidth,
                textClientWidth: text.clientWidth,
                textScrollWidth: text.scrollWidth,
                textOverflow: getComputedStyle(text).textOverflow,
                borderRight: Number.parseFloat(cardStyle.borderRightWidth),
                paddingLeft: Number.parseFloat(cardStyle.paddingLeft),
                paddingRight: Number.parseFloat(cardStyle.paddingRight),
              };
            }),
          };
        });
        assert.ok(geometry.cards.length >= 11, "Render every built-in and plugin theme card");
        for (const item of geometry.cards) {
          const message = `chromium ${viewport.width}x${viewport.height} ${theme} ${item.label}\n${JSON.stringify(item)}`;
          assert.ok(item.card.x >= 0 && item.card.right <= viewport.width, message);
          assert.ok(item.cardScrollWidth <= item.cardClientWidth + 1, message);
          assert.ok(
            item.name.x >= item.card.x + item.borderRight + item.paddingLeft,
            `Theme name starts inside its card. ${message}`,
          );
          assert.ok(
            item.name.right <= item.card.right - item.borderRight - item.paddingRight + 1,
            `Theme name ends inside its card content box. ${message}`,
          );
          assert.equal(item.textOverflow, "ellipsis", message);
          assert.equal(item.title, item.label, `Full theme name remains available. ${message}`);
        }
        const long = geometry.cards.find((item) => item.label === longThemeName);
        assert.ok(long, "Render the long plugin theme name");
        assert.ok(
          long.textScrollWidth > long.textClientWidth,
          `Long theme name is truncated instead of expanding its card. ${JSON.stringify(long)}`,
        );
        assert.deepEqual(errors, []);
        await page.locator(".settings-color-customize summary").click();
        const overflows = await page
          .locator(".settings-color-region")
          .evaluateAll((rows) =>
            rows
              .filter(
                (row) =>
                  row.scrollWidth > row.clientWidth + 1 ||
                  row.getBoundingClientRect().right > innerWidth,
              )
              .map((row) => row.dataset.colorRegion),
          );
        assert.deepEqual(overflows, [], `${theme} color controls at ${viewport.width}px`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
