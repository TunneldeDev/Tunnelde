/* global document, getComputedStyle, innerWidth, innerHeight, window */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, URLSearchParams } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/rdp-toolbar/index.html";
let output;
let server;
let browser;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/rdp-toolbar-"));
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
    preview: { host: "127.0.0.1", strictPort: false },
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

async function geometry(page) {
  return page.locator(".rdp-toolbar").evaluate((toolbar) => {
    const rect = (node) => {
      const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    };
    const target = toolbar.querySelector(".rdp-target");
    return {
      toolbar: rect(toolbar),
      target: rect(target),
      identity: rect(target.querySelector(".rdp-target__identity")),
      hint: target.querySelector(".rdp-toolbar__keyboard-hint")
        ? rect(target.querySelector(".rdp-toolbar__keyboard-hint"))
        : null,
      actions: rect(toolbar.querySelector(".rdp-toolbar__actions")),
      status: rect(target.querySelector('[role="status"]')),
      endpoint: rect(target.querySelector("strong")),
      icon: rect(target.querySelector("svg")),
      resolution: toolbar.querySelector(".td-select__control")
        ? rect(toolbar.querySelector(".td-select__control"))
        : null,
      controls: [...toolbar.querySelectorAll("button")].map(rect),
      scrollWidth: toolbar.scrollWidth,
      clientWidth: toolbar.clientWidth,
    };
  });
}

async function open(page, params) {
  await page.goto(`${server.resolvedUrls.local[0]}${scene}?${new URLSearchParams(params)}`);
  await page.locator(".rdp-toolbar").waitFor();
  await page.evaluate(() => document.fonts.ready);
}

async function popupTheme(page) {
  return page.locator(".td-select__popup").evaluate((popup) => {
    const style = getComputedStyle(popup);
    return { background: style.backgroundColor, color: style.color, border: style.borderColor };
  });
}

async function waitForHighlight(page, option) {
  const id = await option.getAttribute("id");
  await page.locator(`.td-select__control[aria-activedescendant="${id}"]:focus`).waitFor();
}

async function waitForDisplay(page, value) {
  await page
    .getByLabel("Mock display")
    .and(page.getByText(value, { exact: true }))
    .waitFor();
}

function assertBounded(layout, label) {
  const { toolbar, target, identity, hint, status, endpoint, icon, controls } = layout;
  const message = `${label}\n${JSON.stringify(layout)}`;
  assert.ok(layout.scrollWidth <= layout.clientWidth + 1, message);
  assert.ok(target.x >= toolbar.x && target.right <= toolbar.right + 1, message);
  assert.ok(status.width > 0 && status.right <= target.right + 1, message);
  assert.ok(endpoint.right <= status.x && icon.width >= 14, message);
  assert.ok(status.x - endpoint.right <= 27, `Keep status beside endpoint\n${message}`);
  assert.ok(identity.x >= target.x && identity.right <= target.right + 1, message);
  if (hint) {
    assert.ok(hint.x >= target.x && hint.right <= target.right + 1, message);
    assert.ok(hint.y >= target.y && hint.bottom <= target.bottom + 1, message);
    assert.ok(identity.right <= hint.x + 1 || identity.bottom <= hint.y + 1, message);
  }
  for (const control of [status, ...controls]) {
    assert.ok(control.width > 0 && control.height > 0, message);
    assert.ok(control.x >= toolbar.x && control.right <= toolbar.right + 1, message);
    assert.ok(control.y >= toolbar.y && control.bottom <= toolbar.bottom + 1, message);
  }
  for (let i = 0; i < controls.length; i++) {
    for (const other of controls.slice(i + 1)) {
      const control = controls[i];
      assert.ok(
        control.right <= other.x + 1 ||
          other.right <= control.x + 1 ||
          control.bottom <= other.y + 1 ||
          other.bottom <= control.y + 1,
        message,
      );
    }
  }
}

test("a pending resolution offers reconnect in the lower right, including fullscreen", async () => {
  for (const [language, theme, width, fullscreen] of [
    ["de-DE", "light", 360, false],
    ["zh-CN", "dark", 1184, true],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    try {
      const messages = JSON.parse(await readFile(join(root, `src/i18n/${language}.json`), "utf8"));
      await open(page, { language, theme, status: "connected", keyboard: "1", stalled: "1" });
      if (fullscreen) {
        await page.getByRole("button", { name: messages.rdp.fullscreen, exact: true }).click();
        await page.waitForFunction(() => document.fullscreenElement !== null);
      }
      const notice = page.locator(".td-toast");
      await notice.waitFor();
      assert.match(await notice.textContent(), /1920 × 1080/);
      assert.ok(
        await notice.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          return (
            rect.left >= 0 &&
            rect.right <= innerWidth &&
            rect.right > innerWidth - 50 &&
            rect.bottom <= innerHeight &&
            rect.bottom > innerHeight - 100 &&
            node.scrollWidth <= node.clientWidth &&
            (!document.fullscreenElement || document.fullscreenElement.contains(node))
          );
        }),
      );
      await notice.getByRole("button", { name: messages.rdp.retryResize }).click();
      await notice.waitFor({ state: "detached" });
      assert.deepEqual(
        await page.evaluate(() => window.rdpInput.filter((event) => event.kind === "retryResize")),
        [{ kind: "retryResize", id: 9 }],
      );
    } finally {
      await page.close();
    }
  }
});

test("RDP keyboard input returns to a visible local toolbar and Tabs to its first control", async () => {
  const page = await browser.newPage();
  try {
    for (const language of ["zh-CN", "de-DE"]) {
      const messages = JSON.parse(await readFile(join(root, `src/i18n/${language}.json`), "utf8"));
      for (const theme of ["dark", "light"]) {
        for (const width of [1184, 360, 240]) {
          await page.setViewportSize({ width, height: 800 });
          await open(page, { language, theme, status: "connected", keyboard: "1", long: "1" });
          const toolbar = page.getByRole("group", { name: messages.rdp.toolbar });
          const keyboard = page.getByRole("textbox", { name: messages.rdp.keyboardInput });
          const firstControl = toolbar.getByRole("button", {
            name: messages.rdp.advancedSettings,
            exact: true,
          });
          const resolution = toolbar.getByRole("button", {
            name: messages.rdp.resolution,
            exact: true,
          });
          for (const fullscreen of [false, true]) {
            if (fullscreen) {
              await page
                .getByRole("button", { name: messages.rdp.fullscreen, exact: true })
                .click();
              await page.waitForFunction(() => document.fullscreenElement !== null);
            }
            // Reach remote input through the existing sequential Tab order.
            await page.locator(".rdp-toolbar__actions > button").last().focus();
            await page.keyboard.press("Tab");
            assert.equal(await keyboard.evaluate((node) => node === document.activeElement), true);
            assert.equal(await keyboard.getAttribute("aria-keyshortcuts"), "Control+Alt+Home");
            const description = await keyboard.getAttribute("aria-describedby");
            const hint = page.locator(`[id="${description}"]`);
            assert.equal(await hint.textContent(), messages.rdp.keyboardToolbarHint);
            assert.equal(await hint.isVisible(), true);
            assert.equal(
              await hint.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
              true,
            );
            await page.evaluate(() => {
              window.rdpInput = [];
            });
            await page.keyboard.press("Control+Alt+Home");
            assert.equal(await toolbar.evaluate((node) => node === document.activeElement), true);
            const outline = await toolbar.evaluate((node) => {
              const style = getComputedStyle(node);
              return { width: style.outlineWidth, style: style.outlineStyle };
            });
            assert.deepEqual(outline, { width: "2px", style: "solid" });
            await page.waitForFunction(
              () => window.rdpInput.filter((event) => event.kind === "key").length === 4,
            );
            const keys = await page.evaluate(() =>
              window.rdpInput.filter((event) => event.kind === "key"),
            );
            assert.deepEqual(
              keys.map(({ code, pressed }) => ({ code, pressed })),
              [
                { code: "ControlLeft", pressed: true },
                { code: "AltLeft", pressed: true },
                { code: "ControlLeft", pressed: false },
                { code: "AltLeft", pressed: false },
              ],
            );
            assert.equal(await page.evaluate(() => !!document.fullscreenElement), fullscreen);
            const layout = await geometry(page);
            assertBounded(layout, `${language} ${theme} ${width} fullscreen=${fullscreen}`);
            assert.ok(layout.hint.y >= layout.identity.bottom, JSON.stringify(layout));
            if (process.env.TUNNELDE_RDP_SCREENSHOT_DIR) {
              await mkdir(process.env.TUNNELDE_RDP_SCREENSHOT_DIR, { recursive: true });
              await page.screenshot({
                path: join(
                  process.env.TUNNELDE_RDP_SCREENSHOT_DIR,
                  `keyboard-${language}-${theme}-${width}-${fullscreen ? "fullscreen" : "window"}.png`,
                ),
              });
            }
            await page.keyboard.press("Tab");
            assert.equal(
              await firstControl.evaluate((node) => node === document.activeElement),
              true,
            );
            await page.keyboard.press("Tab");
            assert.equal(await resolution.evaluate((node) => node === document.activeElement), true);
            if (fullscreen) {
              await page
                .getByRole("button", { name: messages.rdp.exitFullscreen, exact: true })
                .click();
              await page.waitForFunction(() => document.fullscreenElement === null);
            }
          }
        }
      }
    }
  } finally {
    await page.close();
  }
});

test("RDP recovery keeps localized status, keyboard Cancel and fullscreen exit reachable", async () => {
  const page = await browser.newPage();
  try {
    for (const language of ["zh-CN", "de-DE"]) {
      const messages = JSON.parse(await readFile(join(root, `src/i18n/${language}.json`), "utf8"));
      for (const width of [1184, 280]) {
        await page.setViewportSize({ width, height: 720 });
        for (const fullscreen of [false, true]) {
          await open(page, {
            language,
            status: fullscreen ? "connected" : "reconnecting",
            long: "1",
          });
          if (fullscreen) {
            await page.getByRole("button", { name: messages.rdp.fullscreen, exact: true }).click();
            await page.waitForFunction(() => document.fullscreenElement !== null);
            await page.getByRole("button", { name: "Mock recovery", exact: true }).click();
          }
          const cancel = page.getByRole("button", { name: messages.common.cancel, exact: true });
          await cancel.waitFor();
          assert.equal(
            await page.locator('.rdp-toolbar [role="status"]').textContent(),
            messages.rdp.status.reconnecting,
          );
          assert.equal(await page.locator(".td-select__control").count(), 0);
          assertBounded(
            await geometry(page),
            `${language} ${width} recovery fullscreen=${fullscreen}`,
          );
          if (fullscreen) {
            assert.equal(await page.evaluate(() => document.fullscreenElement !== null), true);
            await page
              .getByRole("button", { name: messages.rdp.exitFullscreen, exact: true })
              .click();
            await page.waitForFunction(() => document.fullscreenElement === null);
          }
          await cancel.focus();
          await cancel.press("Enter");
          assert.equal(await page.getByLabel("Mock action").textContent(), "disconnect");
        }
      }
    }
  } finally {
    await page.close();
  }
});

test("RDP target, status and actions share one row when space is available", async (t) => {
  // 1480 physical pixels at 125% scaling gives 1184 CSS pixels.
  const page = await browser.newPage({
    viewport: { width: 1184, height: 720 },
    deviceScaleFactor: 1.25,
  });
  try {
    for (const theme of ["dark", "light"]) {
      for (const status of ["connecting", "connected"]) {
        await t.test(`${theme} ${status}`, async () => {
          await open(page, { theme, status });
          const layout = await geometry(page);
          console.log(`${theme} ${status} ${JSON.stringify(layout)}`);
          if (process.env.TUNNELDE_RDP_SCREENSHOT_DIR) {
            await mkdir(process.env.TUNNELDE_RDP_SCREENSHOT_DIR, { recursive: true });
            await page.screenshot({
              path: join(process.env.TUNNELDE_RDP_SCREENSHOT_DIR, `${theme}-${status}.png`),
            });
          }
          assertBounded(layout, `${theme} ${status}`);
          if (status === "connected") {
            assert.ok(layout.hint.x >= layout.identity.right, JSON.stringify(layout));
            const centers = [layout.identity, layout.hint].map((r) => r.y + r.height / 2);
            assert.ok(Math.abs(centers[0] - centers[1]) <= 1, JSON.stringify(layout));
          }
          const centers = [layout.target, ...layout.controls].map((r) => r.y + r.height / 2);
          assert.ok(Math.max(...centers) - Math.min(...centers) <= 1, JSON.stringify(layout));
          assert.ok(layout.toolbar.height <= 48, JSON.stringify(layout));
          assert.ok(layout.resolution.width >= 128 && layout.resolution.width <= 280);
          await page.locator(".rdp-toolbar__actions > button").last().click();
          assert.equal(await page.getByLabel("Mock action").textContent(), "disconnect");
        });
      }
    }
  } finally {
    await page.close();
  }
});

test("RDP actions wrap within narrow panels and keep custom resolution and fullscreen exit usable", async () => {
  const page = await browser.newPage({ viewport: { width: 1184, height: 800 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    for (const language of ["zh-CN", "de-DE"]) {
      const messages = JSON.parse(await readFile(join(root, `src/i18n/${language}.json`), "utf8"));
      for (const theme of ["dark", "light"]) {
        for (const status of ["connecting", "connected"]) {
          await open(page, { language, theme, status, long: "1", display: "custom" });
          // Resize the panel without remounting, as in a split workspace.
          for (const width of [1184, 640, 360, 240]) {
            await page.locator(".rdp-page").evaluate((node, value) => {
              node.style.width = `${value}px`;
            }, width);
            const layout = await geometry(page);
            assertBounded(layout, `${language} ${theme} ${status} ${width}`);
            assert.ok(layout.status.width >= 24, JSON.stringify(layout));
            for (const button of await page.locator(".rdp-toolbar button").all()) {
              await button.click({ trial: true });
            }
          }
          const select = page.locator(".td-select__control");
          assert.match(await select.textContent(), /3440 × 1440/);
          await select.click();
          const custom = page.getByRole("option", { name: /3440 × 1440/ });
          assert.equal(await custom.getAttribute("aria-selected"), "true");
          await page.getByRole("option", { name: "1280 × 800", exact: true }).click();
          assert.equal(await page.getByLabel("Mock display").textContent(), "1280x800");
          await select.click();
          await custom.click();
          assert.equal(await page.getByLabel("Mock display").textContent(), "custom");
          const action = (name) => page.getByRole("button", { name, exact: true });
          await action(messages.rdp.advancedSettings).click();
          assert.equal(await page.getByLabel("Mock action").textContent(), "settings");
          if (status === "connected") {
            await action(messages.rdp.sendCtrlAltDelete).click();
            assert.equal(await page.getByLabel("Mock action").textContent(), "secure-attention");
            await action(messages.rdp.fullscreen).click();
            await page.waitForFunction(() => document.fullscreenElement !== null);
            await page
              .getByRole("button", { name: messages.rdp.exitFullscreen, exact: true })
              .waitFor();
            assertBounded(await geometry(page), "fullscreen");
            await action(messages.rdp.exitFullscreen).click();
            await page.waitForFunction(() => document.fullscreenElement === null);
          }
          await page.locator(".rdp-toolbar__actions > button").last().click();
          assert.equal(await page.getByLabel("Mock action").textContent(), "disconnect");
          if (process.env.TUNNELDE_RDP_SCREENSHOT_DIR)
            await page.locator(".rdp-page").screenshot({
              path: join(
                process.env.TUNNELDE_RDP_SCREENSHOT_DIR,
                `${language}-${theme}-${status}-narrow.png`,
              ),
            });
        }
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test("RDP IPv6 toolbar labels keep status and actions usable at wide and narrow widths", async () => {
  const page = await browser.newPage({ viewport: { width: 1184, height: 800 } });
  try {
    for (const host of ["::1", "[::1]", "2001:db8:1234:5678:9abc:def0:1234:5678"]) {
      const label = host === "[::1]" ? "[::1]:43389" : `[${host}]:43389`;
      for (const theme of ["dark", "light"]) {
        for (const status of ["connecting", "connected"]) {
          await open(page, { host, port: "43389", theme, status, language: "de-DE" });
          assert.equal(await page.locator(".rdp-target strong").textContent(), label);
          for (const width of [1184, 360, 240]) {
            await page.locator(".rdp-page").evaluate((node, value) => {
              node.style.width = `${value}px`;
            }, width);
            assertBounded(await geometry(page), `${label} ${theme} ${status} ${width}`);
            for (const button of await page.locator(".rdp-toolbar button").all()) {
              await button.click({ trial: true });
            }
          }
          await page.locator(".rdp-toolbar__actions > button").last().click();
          assert.equal(await page.getByLabel("Mock action").textContent(), "disconnect");
        }
      }
    }
  } finally {
    await page.close();
  }
});

test("RDP resolution options remain visible, clickable and keyboard accessible in browser fullscreen", async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(5_000);
  try {
    const listbox = page.getByRole("listbox");
    const option = page.getByRole("option", { name: "1280 × 800", exact: true });
    const last = page.getByRole("option", { name: "3840 × 2160", exact: true });
    const locale = JSON.parse(await readFile(join(root, "src/i18n/zh-CN.json"), "utf8"));
    const enterFullscreen = page.getByRole("button", { name: locale.rdp.fullscreen, exact: true });
    const exitFullscreen = page.getByRole("button", {
      name: locale.rdp.exitFullscreen,
      exact: true,
    });
    for (const theme of ["dark", "light"]) {
      for (const width of [1184, 360]) {
        // The shorter viewport makes End scroll rows beneath the parked pointer.
        const scrollsOnEnd = width === 1184;
        await page.setViewportSize({ width, height: scrollsOnEnd ? 210 : 300 });
        await open(page, { theme, status: "connected", display: "custom" });
        const select = page.locator(".td-select__control");
        await select.click();
        const ordinaryTheme = await popupTheme(page);
        await select.press("Escape");
        await listbox.waitFor({ state: "detached" });
        await enterFullscreen.click();
        await page.waitForFunction(() => document.fullscreenElement !== null);
        await exitFullscreen.waitFor();
        await select.click();
        await page.locator(".td-select__popup").evaluate(async (popup) => {
          await Promise.all(popup.getAnimations().map((animation) => animation.finished));
        });
        assert.equal(
          await option.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            return node.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
            );
          }),
          true,
          `${theme} ${width} fullscreen resolution option receives pointer input`,
        );
        assert.equal(
          await page.locator(".td-select__popup").evaluate((popup) => {
            const rect = popup.getBoundingClientRect();
            return (
              document.fullscreenElement.contains(popup) &&
              rect.x >= 8 &&
              rect.right <= innerWidth - 8 &&
              rect.y >= 8 &&
              rect.bottom <= innerHeight - 8 &&
              getComputedStyle(popup).position === "fixed"
            );
          }),
          true,
          "Fullscreen popup keeps its owning host and viewport bounds",
        );
        assert.deepEqual(
          await popupTheme(page),
          ordinaryTheme,
          "Fullscreen preserves the ordinary popup theme",
        );
        await option.hover();
        await waitForHighlight(page, option);
        await option.click();
        await waitForDisplay(page, "1280x800");
        await listbox.waitFor({ state: "detached" });
        assert.equal(await select.evaluate((node) => document.activeElement === node), true);
        await page.keyboard.press("ArrowDown");
        await waitForHighlight(page, option);
        if (scrollsOnEnd) await option.and(page.locator(":hover")).waitFor();
        await page.keyboard.press("End");
        if (scrollsOnEnd) {
          await page
            .locator('[role="option"]:hover')
            .filter({ hasNotText: /1280 × 800|3840 × 2160/ })
            .waitFor();
        }
        await waitForHighlight(page, last);
        await page.keyboard.press("Enter");
        await waitForDisplay(page, "3840x2160");
        await listbox.waitFor({ state: "detached" });

        // Exit while the popup is open without a pointer event dismissing it first.
        await select.click();
        await page.evaluate(() => document.exitFullscreen());
        await page.waitForFunction(() => document.fullscreenElement === null);
        await listbox.waitFor({ state: "detached" });
        await enterFullscreen.waitFor();
        assert.equal(await select.evaluate((node) => document.activeElement === node), true);
        await select.click();
        assert.equal(await page.locator("body > .td-select__popup").count(), 1);
        await option.click();
        await waitForDisplay(page, "1280x800");
        await listbox.waitFor({ state: "detached" });
        await page.keyboard.press("ArrowDown");
        await waitForHighlight(page, option);
        await page.keyboard.press("End");
        await waitForHighlight(page, last);
        await page.keyboard.press("Enter");
        await waitForDisplay(page, "3840x2160");
        await listbox.waitFor({ state: "detached" });

        // Entry also dismisses a popup opened before the fullscreen transition.
        await select.click();
        await page.locator(".rdp-page").evaluate((node) => node.requestFullscreen());
        await page.waitForFunction(() => document.fullscreenElement !== null);
        await listbox.waitFor({ state: "detached" });
        await exitFullscreen.waitFor();
        await select.click();
        await option.click();
        await waitForDisplay(page, "1280x800");
        await exitFullscreen.click();
        await page.waitForFunction(() => document.fullscreenElement === null);
      }
    }
  } finally {
    await page.close();
  }
});
