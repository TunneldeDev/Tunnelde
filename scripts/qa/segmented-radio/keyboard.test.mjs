/* global document */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/segmented-radio/index.html";
let output;
let server;
let browser;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/segmented-radio-"));
  const main = await readFile(join(root, "src/main.tsx"), "utf8");
  const styles = main.match(/^import "[^"\n]+\.css";/gm);
  assert.ok(styles?.length, "Load the production stylesheet entry points");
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
  if (browser) await browser.close();
  if (server)
    await new Promise((resolve, reject) =>
      server.httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  if (output) await rm(output, { recursive: true, force: true });
});

async function openPage(options, query = "") {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(10_000);
  await page.goto(`${server.resolvedUrls.local[0]}${scene}${query}`);
  await page.getByRole("radiogroup", { name: "Protocol", exact: true }).waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  return page;
}

async function assertFocused(locator) {
  assert.equal(await locator.evaluate((node) => node === document.activeElement), true);
}

async function assertSelected(group, name) {
  const selected = group.getByRole("radio", { name, exact: true });
  assert.equal(await group.getByRole("radio", { checked: true }).count(), 1);
  assert.equal(await selected.getAttribute("aria-checked"), "true");
  await assertFocused(selected);
}

test("Tab enters the selected radio once in either direction and arrows select with wrap without layout shifts", async () => {
  for (const width of [360, 1280]) {
    for (const theme of ["dark", "light"]) {
      const page = await openPage({ viewport: { width, height: 900 } });
      try {
        await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
        const group = page.getByRole("radiogroup", { name: "Protocol", exact: true });
        const before = page.getByRole("textbox", { name: "Before protocol" });
        const after = page.getByRole("textbox", { name: "After protocol" });
        const geometry = await group.boundingBox();
        await before.focus();
        await page.keyboard.press("Tab");
        await assertSelected(group, "RDP");
        await page.keyboard.press("Tab");
        await assertFocused(after);
        await page.keyboard.press("Shift+Tab");
        await assertSelected(group, "RDP");
        await page.keyboard.press("Shift+Tab");
        await assertFocused(before);
        await page.keyboard.press("Tab");
        for (const [key, name] of [
          ["ArrowRight", "VNC"],
          ["ArrowDown", "SSH"],
          ["ArrowLeft", "VNC"],
          ["ArrowUp", "RDP"],
          ["ArrowLeft", "SSH"],
          ["ArrowUp", "VNC"],
          ["ArrowDown", "SSH"],
          ["ArrowRight", "RDP"],
        ]) {
          await page.keyboard.press(key);
          await assertSelected(group, name);
          assert.deepEqual(await group.boundingBox(), geometry, `${theme} ${width} group bounds`);
        }
        const selected = group.getByRole("radio", { checked: true });
        assert.equal(await selected.evaluate((node) => node.matches(":focus-visible")), true);
        await page.keyboard.press("Tab");
        await assertFocused(after);
        assert.equal(await page.getByLabel("Submissions").textContent(), "0");
      } finally {
        await page.close();
      }
    }
  }
});

test("Space and click select without submitting while fieldsets and native form submission still work", async () => {
  const page = await openPage();
  try {
    const group = page.getByRole("radiogroup", { name: "Protocol", exact: true });
    const ssh = group.getByRole("radio", { name: "SSH", exact: true });
    await ssh.focus();
    await page.keyboard.press("Space");
    await assertSelected(group, "SSH");
    await group.getByRole("radio", { name: "VNC", exact: true }).click();
    assert.equal(await group.getByRole("radio", { checked: true }).textContent(), "VNC");
    await page.keyboard.press("Enter");
    assert.equal(await page.getByLabel("Submissions").textContent(), "0");
    const before = page.getByRole("textbox", { name: "Before protocol" });
    const after = page.getByRole("textbox", { name: "After protocol" });
    await page.getByRole("checkbox", { name: "Disable protocol" }).check();
    assert.equal(await ssh.isDisabled(), true);
    await before.focus();
    await page.keyboard.press("Tab");
    await assertFocused(after);
    await page.keyboard.press("Shift+Tab");
    await assertFocused(before);
    await group.getByRole("radio", { name: "VNC", exact: true }).press("ArrowLeft");
    assert.equal(await group.getByRole("radio", { checked: true }).textContent(), "VNC");
    await page.getByRole("checkbox", { name: "Disable protocol" }).uncheck();
    await before.focus();
    await page.keyboard.press("Tab");
    await assertSelected(group, "VNC");
    await after.focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.getByLabel("Submissions").textContent(), "1");
    await page.getByRole("button", { name: "Submit protocol" }).click();
    assert.equal(await page.getByLabel("Submissions").textContent(), "2");
  } finally {
    await page.close();
  }
});

test("RDP resolution arrows update the real fields and Tab exits into the current mode controls", async () => {
  const page = await openPage();
  try {
    const group = page.getByRole("radiogroup", { name: "Resolution", exact: true });
    await page.getByRole("textbox", { name: "Before resolution" }).focus();
    await page.keyboard.press("Tab");
    await assertSelected(group, "Follow window");
    await page.keyboard.press("ArrowRight");
    await assertSelected(group, "Preset resolution");
    const preset = page.getByRole("button", { name: "Preset resolution", exact: true });
    await preset.waitFor();
    await page.keyboard.press("Tab");
    await assertFocused(preset);
    await page.keyboard.press("Shift+Tab");
    await assertSelected(group, "Preset resolution");
    await page.keyboard.press("ArrowDown");
    await assertSelected(group, "Custom resolution");
    assert.equal(await preset.count(), 0);
    const customWidth = page.getByRole("spinbutton", { name: "Custom width" });
    const customHeight = page.getByRole("spinbutton", { name: "Custom height" });
    await page.keyboard.press("Tab");
    await assertFocused(customWidth);
    await customWidth.fill("1800");
    await page.keyboard.press("Tab");
    await assertFocused(customHeight);
    await page.keyboard.press("Tab");
    await assertFocused(page.getByRole("textbox", { name: "After resolution" }));
    await group.getByRole("radio", { name: "Custom resolution", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await assertSelected(group, "Follow window");
    assert.equal(await customWidth.count(), 0);
    await page.keyboard.press("ArrowLeft");
    await assertSelected(group, "Custom resolution");
    assert.equal(await customWidth.inputValue(), "1800");
    assert.equal(await customHeight.inputValue(), "900");
  } finally {
    await page.close();
  }
});

test("arrows reveal offscreen options in a wrapped scrolled form without changing control geometry", async () => {
  for (const theme of ["dark", "light"]) {
    const page = await openPage({ viewport: { width: 360, height: 640 } }, "?scroll=1");
    try {
      await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
      const form = page.getByRole("form", { name: "RDP form" });
      const group = form.getByRole("radiogroup", { name: "Resolution", exact: true });
      const first = group.getByRole("radio", { name: "Follow window", exact: true });
      const last = group.getByRole("radio", { name: "Custom resolution", exact: true });
      const geometry = () =>
        group.evaluate((node) => {
          const groupRect = node.getBoundingClientRect();
          return {
            width: groupRect.width,
            height: groupRect.height,
            radios: [...node.children].map((radio) => {
              const rect = radio.getBoundingClientRect();
              return {
                x: rect.x - groupRect.x,
                y: rect.y - groupRect.y,
                width: rect.width,
                height: rect.height,
              };
            }),
          };
        });
      await first.focus();
      const initial = await geometry();
      assert.ok(initial.radios[2].y > initial.radios[0].y, "Production RDP options wrap");
      const initialScroll = await form.evaluate((node) => node.scrollTop);
      const formBounds = await form.boundingBox();
      const lastBounds = await last.boundingBox();
      assert.ok(
        lastBounds.y + lastBounds.height > formBounds.y + formBounds.height,
        "Last radio starts offscreen",
      );
      await page.keyboard.press("ArrowLeft");
      await assertSelected(group, "Custom resolution");
      assert.ok(
        (await form.evaluate((node) => node.scrollTop)) > initialScroll,
        "Focus scrolls the form",
      );
      const visible = await last.boundingBox();
      assert.ok(
        visible.y >= formBounds.y && visible.y + visible.height <= formBounds.y + formBounds.height,
        `Selected radio is visible ${JSON.stringify({ visible, formBounds, currentFormBounds: await form.boundingBox(), scrollTop: await form.evaluate((node) => node.scrollTop) })}`,
      );
      assert.deepEqual(await geometry(), initial, "Scrolling preserves relative control geometry");
      await page.keyboard.press("ArrowRight");
      await assertSelected(group, "Follow window");
      const firstBounds = await first.boundingBox();
      assert.ok(
        firstBounds.y >= formBounds.y &&
          firstBounds.y + firstBounds.height <= formBounds.y + formBounds.height,
        "Wrapped selection stays visible in both directions",
      );
      assert.deepEqual(await geometry(), initial);
    } finally {
      await page.close();
    }
  }
});
