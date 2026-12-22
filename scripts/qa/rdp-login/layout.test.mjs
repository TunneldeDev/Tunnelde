/* global document, getComputedStyle */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, URLSearchParams } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/rdp-login/index.html";
let output;
let server;
let browser;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/rdp-login-"));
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
    build: { outDir: output, rollupOptions: { input: join(root, scene) } },
  });
  server = await preview({
    root,
    logLevel: "error",
    build: { outDir: output },
    preview: { port: 0 },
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

test("saved RDP Remember precedes expanded settings visually and by keyboard at wide and narrow widths", async () => {
  const page = await browser.newPage({ viewport: { width: 1184, height: 1800 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    for (const language of ["en-US", "de-DE"]) {
      const messages = JSON.parse(await readFile(join(root, `src/i18n/${language}.json`), "utf8"));
      for (const theme of ["light", "dark"]) {
        await page.goto(
          `${server.resolvedUrls.local[0]}${scene}?${new URLSearchParams({ language, theme })}`,
        );
        const password = page.locator('input[type="password"]');
        const remember = page.getByRole("switch", { name: messages.connect.remember, exact: true });
        const summary = page.locator("summary");
        await password.waitFor();
        for (const width of [1184, 360, 240]) {
          await page.locator(".rdp-page").evaluate((node, value) => {
            node.style.width = `${value}px`;
          }, width);
          for (const expanded of [false, true]) {
            await page.locator("details").evaluate((node, value) => {
              node.open = value;
            }, expanded);
            await page.locator("details").evaluate(async (node) => {
              await Promise.all(
                node.getAnimations({ subtree: true }).map((animation) => animation.finished),
              );
            });
            const layout = await page.locator(".rdp-login").evaluate((form) => {
              const rect = (node) => {
                const { x, y, right, bottom, width, height } = node.getBoundingClientRect();
                return { x, y, right, bottom, width, height };
              };
              return {
                form: rect(form),
                password: rect(form.querySelector(".td-password-input")),
                remember: rect(form.querySelector(":scope > .td-switch-row")),
                summary: rect(form.querySelector("summary")),
                overflow: [...form.querySelectorAll("*")]
                  .filter((node) => {
                    if (
                      !node.getClientRects().length ||
                      getComputedStyle(node).visibility === "hidden"
                    )
                      return false;
                    const r = rect(node);
                    if (!r.width || !r.height) return false;
                    const f = rect(form);
                    return r.x < f.x - 1 || r.right > f.right + 1;
                  })
                  .map((node) => ({
                    tag: node.tagName,
                    class: node.getAttribute("class"),
                    rect: rect(node),
                  })),
              };
            });
            const label = `${language} ${theme} ${width} expanded=${expanded}`;
            assert.deepEqual(layout.overflow, [], `${label} ${JSON.stringify(layout)}`);
            assert.ok(layout.password.bottom <= layout.remember.y, label);
            assert.ok(layout.remember.bottom <= layout.summary.y, label);
            await password.focus();
            await page.keyboard.press("Tab");
            assert.equal(
              await page
                .getByRole("button", { name: messages.common.showPassword, exact: true })
                .evaluate((node) => node === document.activeElement),
              true,
              label,
            );
            await page.keyboard.press("Tab");
            assert.equal(
              await remember.evaluate((node) => node === document.activeElement),
              true,
              label,
            );
            await page.keyboard.press("Space");
            assert.equal(await remember.getAttribute("aria-checked"), "true", label);
            await page.keyboard.press("Space");
            await page.keyboard.press("Tab");
            assert.equal(
              await summary.evaluate((node) => node === document.activeElement),
              true,
              label,
            );
            await page.keyboard.press("Shift+Tab");
            assert.equal(
              await remember.evaluate((node) => node === document.activeElement),
              true,
              label,
            );
            if (
              process.env.TUNNELDE_RDP_LOGIN_SCREENSHOT_DIR &&
              language === "de-DE" &&
              width !== 240
            ) {
              await mkdir(process.env.TUNNELDE_RDP_LOGIN_SCREENSHOT_DIR, { recursive: true });
              await page.locator(".rdp-login").screenshot({
                path: join(
                  process.env.TUNNELDE_RDP_LOGIN_SCREENSHOT_DIR,
                  `${theme}-${width}-${expanded ? "expanded" : "collapsed"}.png`,
                ),
              });
            }
            console.log(label);
          }
        }
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test("RDP hydration skips disabled credentials and one-time endpoints omit Remember", async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${server.resolvedUrls.local[0]}${scene}?loading=1`);
    const remember = page.getByRole("switch", { name: "Remember password", exact: true });
    assert.equal(await remember.isDisabled(), true);
    assert.equal(await page.locator('input[type="password"]').isDisabled(), true);
    await page.locator("summary").focus();
    await page.keyboard.press("Shift+Tab");
    assert.equal(
      await page
        .locator('input[autocomplete="username"]')
        .evaluate((node) => node === document.activeElement),
      true,
    );
    await page.locator("summary").click();
    assert.equal(
      await page.locator("fieldset.rdp-advanced").evaluate((node) => node.disabled),
      true,
    );

    await page.goto(`${server.resolvedUrls.local[0]}${scene}?oneTime=1`);
    await page.locator('input[type="password"]').waitFor();
    await page.locator("summary").click();
    assert.equal(await remember.count(), 0);
    await page.getByRole("button", { name: "Show password", exact: true }).focus();
    await page.keyboard.press("Tab");
    assert.equal(
      await page.locator("summary").evaluate((node) => node === document.activeElement),
      true,
    );
  } finally {
    await page.close();
  }
});
