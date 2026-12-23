/* global document, window, getComputedStyle */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { startVncScene } from "./browser.mjs";

describe("VNC login layout with production controls and styles", () => {
  let scene;
  const screenshots = process.env.TUNNELDE_VNC_SCREENSHOT_DIR;
  before(async () => {
    scene = await startVncScene();
    if (screenshots) await mkdir(screenshots, { recursive: true });
  });
  after(async () => scene?.close());

  for (const panelWidth of [1280, 360]) {
    for (const theme of ["dark", "light"]) {
      test(`saved login keeps paired fields and keyboard order at ${panelWidth}px in ${theme}`, async () => {
        // Keep the window wide so the narrow case verifies the pane's own container width.
        const page = await scene.browser.newPage({ viewport: { width: 1440, height: 800 } });
        try {
          const errors = [];
          page.on("pageerror", (error) => errors.push(error.message));
          await page.goto(`${scene.url}?saved=1`);
          await page.waitForFunction(() => window.fixture?.profileLoads === 1);
          await page.evaluate(
            ({ panelWidth, theme }) => {
              document.documentElement.dataset.theme = theme;
              document.getElementById("root").style.width = `${panelWidth}px`;
            },
            { panelWidth, theme },
          );
          assert.equal(
            await page.locator(".vnc-page").evaluate((node) => node.getBoundingClientRect().width),
            panelWidth,
          );
          const form = page.locator(".vnc-login");
          const host = form.getByLabel("Host", { exact: true });
          const port = form.getByLabel("Port", { exact: true });
          const username = form.getByLabel("Username (if required)", { exact: true });
          const password = form.getByLabel("Password (if required)", { exact: true });
          const remember = form.getByRole("switch", { name: "Remember password" });
          const submit = form.getByRole("button", { name: "Connect", exact: true });
          await remember.waitFor();
          await page.evaluate(() => document.fonts.ready);
          assert.equal(await password.inputValue(), "");
          assert.equal(await page.evaluate(() => window.fixture.connections), 0);
          if (screenshots)
            await page.locator(".vnc-page").screenshot({
              path: join(screenshots, `vnc-login-${panelWidth}-${theme}.png`),
            });

          // Empty passwords have no reveal action or extra tab stop.
          const reveal = form.getByRole("button", { name: "Show password", exact: true });
          assert.equal(await reveal.count(), 0);
          await host.focus();
          for (const control of [port, username, password, remember, submit]) {
            await page.keyboard.press("Tab");
            assert.equal(await control.evaluate((node) => node === document.activeElement), true);
          }
          await password.fill("fixture");
          await page.keyboard.press("Tab");
          assert.equal(await reveal.evaluate((node) => node === document.activeElement), true);
          await password.fill("");
          assert.equal(await reveal.count(), 0);
          // Sample one layout so focus scrolling cannot move the origin between measurements.
          const bounds = await form
            .locator('input, [role="switch"], button[type="submit"]')
            .evaluateAll((controls) =>
              controls.map((node) => {
                const { x, y, width, height } = node.getBoundingClientRect();
                return { x, y, width, height };
              }),
            );
          const [h, p, u, pass, rem, action] = bounds;
          if (panelWidth > 420) {
            assert.ok(Math.abs(h.y - p.y) < 1, "Host and Port share a row");
            assert.ok(Math.abs(u.y - pass.y) < 1, "Username and Password share a row");
            assert.ok(u.y > h.y + h.height, "Credentials follow the endpoint row");
            assert.ok(Math.abs(h.x - u.x) < 1 && Math.abs(p.x - pass.x) < 1);
            assert.ok(Math.abs(h.width - u.width) < 1 && Math.abs(p.width - pass.width) < 1);
          } else {
            for (let index = 1; index < 4; index++) {
              assert.ok(
                bounds[index].y > bounds[index - 1].y + bounds[index - 1].height,
                `Stack field ${index + 1} below the previous field: ${JSON.stringify(bounds)}`,
              );
              assert.ok(Math.abs(bounds[index].x - h.x) < 1);
              assert.ok(Math.abs(bounds[index].width - h.width) < 1);
            }
          }
          assert.ok(rem.y > pass.y + pass.height, "Remember follows credentials");
          assert.ok(action.y > rem.y + rem.height, "Submit follows Remember");
          assert.ok(await submit.evaluate((node) => node.classList.contains("td-btn--primary")));
          assert.ok(
            await page
              .locator(".vnc-page")
              .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
          );
          assert.ok(await form.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
          assert.deepEqual(errors, []);
        } finally {
          await page.close();
        }
      });

      test(`idle viewport stays measurable on the panel background at ${panelWidth}px in ${theme}`, async () => {
        const page = await scene.browser.newPage({ viewport: { width: panelWidth, height: 800 } });
        try {
          await page.goto(scene.url);
          await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
          }, theme);
          await page.locator(".vnc-login").waitFor();
          const surface = page.locator(".vnc-surface");
          const bounds = await surface.boundingBox();
          assert.ok(bounds.width > 0 && bounds.height >= 200);
          const colors = await surface.evaluate((node) => ({
            surface: getComputedStyle(node).backgroundColor,
            panel: getComputedStyle(document.querySelector(".vnc-page")).backgroundColor,
          }));
          assert.equal(colors.surface, colors.panel);
          assert.notEqual(colors.surface, "rgb(0, 0, 0)");
        } finally {
          await page.close();
        }
      });
    }
  }

  test("XVP target follows credentials in DOM and keyboard order", async () => {
    const page = await scene.browser.newPage({ viewport: { width: 360, height: 800 } });
    try {
      await page.goto(`${scene.url}?auth=target&saved=1`);
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      const form = page.locator(".vnc-login");
      const target = form.locator('input[id$="-target"]');
      await target.waitFor();
      const password = form.locator('input[id$="-password"]');
      assert.ok((await target.boundingBox()).y > (await password.boundingBox()).y);
      await password.fill("fixture");
      await page.keyboard.press("Tab");
      assert.equal(
        await form
          .getByRole("button", { name: "Show password" })
          .evaluate((node) => node === document.activeElement),
        true,
      );
      await page.keyboard.press("Tab");
      assert.equal(await target.evaluate((node) => node === document.activeElement), true);
      await page.keyboard.press("Tab");
      const remember = form.getByRole("switch", { name: "Remember password" });
      assert.equal(await remember.evaluate((node) => node === document.activeElement), true);
      assert.ok((await remember.boundingBox()).y > (await target.boundingBox()).y);
      await page.keyboard.press("Tab");
      assert.equal(
        await form
          .getByRole("button", { name: "Connect", exact: true })
          .evaluate((node) => node === document.activeElement),
        true,
      );
      await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    } finally {
      await page.close();
    }
  });
});
