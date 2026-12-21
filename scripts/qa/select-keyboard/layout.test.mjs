/* global document */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/select-keyboard/index.html";
let output;
let server;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/select-keyboard-"));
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

async function waitForDialogAnimations(page) {
  await page.getByRole("dialog").evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished));
  });
}

test("keeps Select footer keyboard focus on an ordinary page", async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  try {
    await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
    const trigger = page.getByRole("button", { name: "Page language" });
    await trigger.click();
    await trigger.press("Tab");
    const action = page.locator(".td-select__action");
    await assertActive(page, action, "Tab from the trigger reaches the footer action");

    await action.press("Shift+Tab");
    await assertActive(page, trigger, "Shift+Tab from the footer returns to the trigger");
    assert.equal(await page.getByRole("listbox").count(), 1, "Shift+Tab keeps the popup open");

    await trigger.press("Escape");
    assert.equal(await page.getByRole("listbox").count(), 0, "Escape closes the popup");
    await assertActive(page, trigger, "Escape restores the trigger focus");

    await trigger.click();
    await trigger.press("Tab");
    await action.press("Tab");
    assert.equal(
      await page.getByRole("listbox").count(),
      0,
      "Tab from the footer closes the popup",
    );
    await assertActive(
      page,
      page.getByRole("button", { name: "After page select" }),
      "Tab from the footer follows the trigger's natural page order",
    );
  } finally {
    await page.close();
    await browser.close();
  }
});

test("restores Select focus for footer dialogs and handles a Select inside Dialog", async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  try {
    await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
    const pageTrigger = page.getByRole("button", { name: "Page language" });
    await pageTrigger.click();
    await page.getByRole("listbox").waitFor();
    await pageTrigger.press("Tab");
    const pageAction = page.locator(".td-select__action");
    await pageAction.waitFor();
    await pageAction.press("Enter");
    const parentDialog = page.getByRole("dialog", { name: "Page dialog" });
    await parentDialog.waitFor();
    await waitForDialogAnimations(page);
    await page.getByRole("button", { name: "Close page dialog" }).click();
    await assertActive(
      page,
      pageTrigger,
      "Closing a footer-opened Dialog restores the Select trigger",
    );

    await page.getByRole("button", { name: "Open page dialog directly" }).click();
    await parentDialog.waitFor();
    await waitForDialogAnimations(page);
    const dialogTrigger = page.getByRole("button", { name: "Dialog language" });
    await dialogTrigger.waitFor();
    await dialogTrigger.click();
    await page.getByRole("listbox").waitFor();
    await dialogTrigger.press("Tab");
    const nestedAction = page.getByRole("button", { name: "Open nested dialog" });
    await nestedAction.waitFor();
    await assertActive(page, nestedAction, "Dialog Select trigger Tab reaches its footer action");
    await nestedAction.press("Tab");
    const afterDialogSelect = page.getByRole("button", { name: "After dialog select" });
    await assertActive(
      page,
      afterDialogSelect,
      "Dialog Select footer Tab stays in the Dialog focus order",
    );
    assert.equal(
      await parentDialog.evaluate((node) => node.contains(document.activeElement)),
      true,
      "Dialog Select footer Tab does not leave the Dialog",
    );
    await dialogTrigger.click();
    await page.getByRole("listbox").waitFor();
    await dialogTrigger.press("Tab");
    await nestedAction.waitFor();
    await nestedAction.press("Shift+Tab");
    await assertActive(
      page,
      dialogTrigger,
      "Dialog Select footer Shift+Tab returns to its trigger",
    );
    assert.equal(
      await page.getByRole("listbox").count(),
      1,
      "Dialog Shift+Tab keeps the popup open",
    );
    assert.equal(
      await parentDialog.evaluate((node) => node.contains(document.activeElement)),
      true,
      "Dialog Select footer Shift+Tab does not leave the Dialog",
    );
    await dialogTrigger.press("Tab");
    await nestedAction.press("Enter");
    await page.getByRole("dialog", { name: "Nested dialog" }).waitFor();
    await page.getByRole("button", { name: "Close nested dialog" }).click();
    await parentDialog.waitFor();
    await dialogTrigger.waitFor();
    await assertActive(
      page,
      dialogTrigger,
      "Closing a nested footer-opened Dialog restores the Select trigger inside Dialog",
    );
    await dialogTrigger.click();
    await page.getByRole("listbox").waitFor();
    await dialogTrigger.press("Escape");
    assert.equal(await page.getByRole("listbox").count(), 0, "Child Select consumes Escape first");
    assert.equal(await parentDialog.count(), 1, "Child Select Escape keeps the parent Dialog open");
    await assertActive(
      page,
      dialogTrigger,
      "Child Select Escape keeps Dialog focus at its trigger",
    );
  } finally {
    await page.close();
    await browser.close();
  }
});

async function assertActive(page, locator, message) {
  assert.equal(await locator.evaluate((node) => node === document.activeElement), true, message);
}
