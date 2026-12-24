/* global document, window, getComputedStyle */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { startVncScene } from "./browser.mjs";

async function assertViewport(original, connected = false) {
  const state = await original.evaluate((node) => {
    const bounds = node.getBoundingClientRect();
    return {
      retained: node.isConnected && node === document.querySelector(".vnc-surface"),
      width: bounds.width,
      height: bounds.height,
      background: getComputedStyle(node).backgroundColor,
      panel: getComputedStyle(document.querySelector(".vnc-page")).backgroundColor,
    };
  });
  assert.equal(state.retained, true, "Keep the same mounted viewport across connection states");
  assert.ok(state.width > 0 && state.height >= 200, "Viewport remains measurable");
  assert.equal(state.background, connected ? "rgb(0, 0, 0)" : state.panel);
}

test("VNC decodes a fragmented framebuffer and sends keyboard and pointer input", async () => {
  const screenshots = process.env.TUNNELDE_VNC_SCREENSHOT_DIR;
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const scene = await startVncScene();
  const { browser } = scene;
  try {
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 360, height: 640 },
    ]) {
      for (const theme of ["dark", "light"]) {
        const page = await browser.newPage({ viewport });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(scene.url);
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        await page.locator(".vnc-surface").waitFor();
        const original = await page.locator(".vnc-surface").elementHandle();
        await assertViewport(original);
        await page.getByRole("button", { name: "Connect", exact: true }).click();
        await page.waitForFunction(() => {
          const canvas = document.querySelector("canvas");
          return canvas?.getContext("2d")?.getImageData(20, 20, 1, 1).data[0] === 200;
        });
        await assertViewport(original, true);
        const viewportAtConnect = await page.evaluate(() => window.fixture.viewportAtConnect);
        assert.ok(viewportAtConnect.width > 0 && viewportAtConnect.height >= 200);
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
        await page.locator(".vnc-login").waitFor();
        await assertViewport(original);
        assert.deepEqual(errors, []);
        await page.close();

        const failure = await browser.newPage({ viewport });
        failure.on("pageerror", (error) => errors.push(error.message));
        await failure.goto(`${scene.url}?auth=fail&language=de-DE`);
        await failure.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        await failure.locator(".vnc-surface").waitFor();
        const failureViewport = await failure.locator(".vnc-surface").elementHandle();
        await failure.getByRole("button", { name: "Verbinden", exact: true }).click();
        const password = failure.getByLabel("Passwort (falls erforderlich)", { exact: true });
        await password.waitFor();
        await assertViewport(failureViewport);
        await password.fill("fixture-rejected-password");
        await failure.getByRole("button", { name: "Verbinden", exact: true }).click();
        const notice = failure.locator(".td-toasts .td-toast--error");
        await notice.waitFor();
        assert.ok((await notice.textContent()).includes("Anmeldung"));
        assert.equal(await failure.locator(".vnc-page [role=alert]").count(), 0);
        assert.equal(await password.inputValue(), "");
        await assertViewport(failureViewport);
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
    await scene.close();
  }
});
