/* global document, window */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

test("VNC decodes a fragmented framebuffer and sends keyboard and pointer input", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const scene = "scripts/qa/vnc/index.html";
  await mkdir(join(root, ".tmp"), { recursive: true });
  const output = await mkdtemp(join(root, ".tmp/vnc-acceptance-"));
  const screenshots = process.env.TUNNELDE_VNC_SCREENSHOT_DIR;
  if (screenshots) await mkdir(screenshots, { recursive: true });
  let server;
  let browser;
  try {
    const main = await readFile(join(root, "src/main.tsx"), "utf8");
    const styles = main.match(/^import "[^"\n]+\.css";/gm);
    await build({
      root,
      logLevel: "error",
      plugins: [
        {
          name: "production-styles",
          resolveId: (id) =>
            id === "virtual:production-styles" ? "\0production-styles" : undefined,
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
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 360, height: 640 },
    ]) {
      for (const theme of ["dark", "light"]) {
        const page = await browser.newPage({ viewport });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        await page.getByRole("button", { name: "Connect", exact: true }).click();
        await page.waitForFunction(() => {
          const canvas = document.querySelector("canvas");
          return canvas?.getContext("2d")?.getImageData(20, 20, 1, 1).data[0] === 200;
        });
        const pixel = await page
          .locator(".vnc-surface canvas")
          .evaluate((canvas) => [...canvas.getContext("2d").getImageData(20, 20, 1, 1).data]);
        assert.deepEqual(pixel, [200, 80, 40, 255]);
        await page.locator(".vnc-surface canvas").click({ position: { x: 20, y: 20 } });
        await page.keyboard.press("a");
        await page.waitForFunction(() =>
          window.fixture.keys.some((event) => event[1] === 1 && event[7] === 97),
        );
        assert.ok(
          await page.evaluate(() => window.fixture.pointers.some((event) => event[1] === 1)),
        );
        await page.keyboard.down("Shift");
        await page.waitForFunction(() =>
          window.fixture.keys.some(
            (event) => event[1] === 1 && event[6] === 255 && event[7] === 225,
          ),
        );
        await page.mouse.move(40, 90);
        await page.mouse.down();
        await page.evaluate(() => {
          window.fixture.pointers.length = 0;
          window.fixture.setDesktopActive(false);
        });
        await page.waitForFunction(() =>
          window.fixture.keys.some(
            (event) => event[1] === 0 && event[6] === 255 && event[7] === 225,
          ),
        );
        await page.waitForFunction(() => window.fixture.pointers.some((event) => event[1] === 0));
        await page.mouse.up();
        await page.keyboard.up("Shift");
        assert.equal(await page.evaluate(() => window.fixture.closed), false);
        await page.evaluate(() => window.fixture.setDesktopActive(true));
        if (screenshots)
          await page.screenshot({ path: join(screenshots, `vnc-${viewport.width}-${theme}.png`) });
        assert.ok(
          await page
            .locator(".vnc-page")
            .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        );
        await page.getByRole("button", { name: "Disconnect", exact: true }).click();
        await page.waitForFunction(() => window.fixture.closed);
        assert.deepEqual(errors, []);
        await page.close();

        const failure = await browser.newPage({ viewport });
        failure.on("pageerror", (error) => errors.push(error.message));
        await failure.goto(`${server.resolvedUrls.local[0]}${scene}?auth=fail&language=de-DE`);
        await failure.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        await failure.getByRole("button", { name: "Verbinden", exact: true }).click();
        const password = failure.getByLabel("Passwort (falls erforderlich)", { exact: true });
        await password.fill("fixture-rejected-password");
        await failure.getByRole("button", { name: "Verbinden", exact: true }).click();
        await failure.getByRole("alert").waitFor();
        assert.ok((await failure.getByRole("alert").textContent()).includes("Anmeldung"));
        assert.equal(await password.inputValue(), "");
        assert.ok(
          await failure
            .locator(".vnc-page")
            .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        );
        assert.ok(
          await failure
            .locator(".vnc-login")
            .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        );
        if (screenshots)
          await failure.screenshot({
            path: join(screenshots, `vnc-auth-failure-${viewport.width}-${theme}.png`),
            fullPage: true,
          });
        assert.deepEqual(errors, []);
        await failure.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    if (server)
      await new Promise((resolve, reject) =>
        server.httpServer.close((error) => (error ? reject(error) : resolve())),
      );
    await rm(output, { recursive: true, force: true });
  }
});
