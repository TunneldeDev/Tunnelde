/* global document, innerWidth, innerHeight, requestAnimationFrame */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { build, preview } from "vite";
import { checkClientStep, checkQuickConnect, checkTour } from "./tour.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scene = "scripts/qa/command-palette/index.html";
let output;
let server;

before(async () => {
  await mkdir(join(root, ".tmp"), { recursive: true });
  output = await mkdtemp(join(root, ".tmp/command-palette-"));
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

test("a tour launched from the palette tracks its anchor and returns focus", () =>
  checkTour(`${server.resolvedUrls.local[0]}${scene}`, root, checkQuickConnect));

test("the tour reveals a usable connection client and stays open during interaction", () =>
  checkTour(`${server.resolvedUrls.local[0]}${scene}`, root, checkClientStep));

async function assertFocused(locator, label) {
  assert.equal(await locator.evaluate((node) => node === document.activeElement), true, label);
}

async function assertTabCycle(page, controls) {
  await controls[0].focus();
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let step = 1; step <= controls.length * 2; step++) {
      await page.keyboard.press(key);
      const index = (key === "Tab" ? step : controls.length * 2 - step) % controls.length;
      const active = await page.evaluate(() => ({
        tag: document.activeElement.tagName,
        role: document.activeElement.getAttribute("role"),
        label:
          document.activeElement.getAttribute("aria-label") || document.activeElement.textContent,
        tabIndex: document.activeElement.tabIndex,
      }));
      assert.notEqual(active.role, "option", `${key} entered a result ${JSON.stringify(active)}`);
      await assertFocused(controls[index], `${key} step ${step} focused ${JSON.stringify(active)}`);
    }
  }
}

test("command palette cycles tabbable controls without focusing results in either direction", async () => {
  const browser = await chromium.launch();
  try {
    for (const locale of ["en-US", "zh-CN"]) {
      const page = await browser.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${server.resolvedUrls.local[0]}${scene}?keyboard&locale=${locale}`);
      const opener = page.getByRole("button", { name: "Open command palette", exact: true });
      await opener.click();
      const input = page.locator(".td-palette input[role=combobox]");
      await input.waitFor();
      await assertFocused(input, "Opening focuses the search input");
      assert.equal(await page.locator(".td-palette__item[tabindex='-1']").count(), 100);
      const clear = page.locator(".td-search > button").first();
      const filter = page.locator(".td-search__filter");
      const previous = page.locator(".td-palette__paging button").first();
      const next = page.locator(".td-palette__paging button").last();
      assert.equal(await previous.isDisabled(), true);
      await assertTabCycle(page, [input, clear, filter, next]);
      const result = page.locator(".td-palette__item").first();
      await result.focus();
      await page.keyboard.press("Shift+Tab");
      await assertFocused(next, "Reverse Tab from an excluded result reaches the last control");
      await result.focus();
      await page.keyboard.press("Tab");
      await assertFocused(input, "Tab from an excluded result reaches the first control");

      await next.focus();
      await page.keyboard.press("Enter");
      assert.equal(await previous.isEnabled(), true);
      assert.equal(await next.isEnabled(), true);
      await assertTabCycle(page, [input, clear, filter, previous, next]);
      await next.focus();
      await page.keyboard.press("Enter");
      assert.equal(await next.isDisabled(), true);
      await assertTabCycle(page, [input, clear, filter, previous]);

      await input.fill(">welcome");
      await assertTabCycle(page, [input, clear, filter]);
      await filter.focus();
      await page.keyboard.press("ArrowDown");
      const menu = page.getByRole("menu");
      await menu.waitFor();
      await assertFocused(menu.getByRole("menuitem").first(), "Filter opens on its first field");
      await page.keyboard.press("ArrowDown");
      await assertFocused(menu.getByRole("menuitem").nth(1), "Filter arrows move between fields");
      await page.keyboard.press("Escape");
      assert.equal(await menu.count(), 0);
      await assertFocused(filter, "Escape restores the filter trigger");
      assert.equal(await page.getByRole("dialog").count(), 1);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      assert.equal(await input.inputValue(), ">welcome @id:");
      await assertFocused(input, "Choosing a field returns to the search input");

      await input.fill(">");
      const selected = await input.getAttribute("aria-activedescendant");
      await input.press("ArrowDown");
      assert.notEqual(await input.getAttribute("aria-activedescendant"), selected);
      await assertFocused(input, "Arrow navigation retains input focus");
      await input.press("ArrowUp");
      assert.equal(await input.getAttribute("aria-activedescendant"), selected);
      await input.fill(locale === "zh-CN" ? ">欢迎" : ">welcome");
      await input.press("Enter");
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(await page.getByLabel("Active page").textContent(), "page:welcome");
      await assertFocused(opener, "Activation restores the opener");

      await opener.click();
      await input.fill("");
      const scope = page.locator(".td-palette__scope .td-select__control");
      const folder = page.locator(".td-palette__scope > button");
      await assertTabCycle(page, [input, filter, scope, folder, next]);
      await scope.focus();
      await page.keyboard.press("Enter");
      const popup = page.locator(".td-select__popup");
      await popup.waitFor();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      assert.ok((await scope.textContent()).includes("C:/palette-second"));
      await assertFocused(scope, "Selecting a scope retains trigger focus");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      assert.equal(await popup.count(), 0);
      assert.equal(await page.getByRole("dialog").count(), 1);
      await assertFocused(scope, "Escape closes only the Select");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      assert.equal(await popup.count(), 0);
      await assertFocused(folder, "Tab leaves the open Select for the folder button");
      await input.fill("f");
      await assertTabCycle(page, [input, clear, filter, scope, folder, next]);
      // Compatible owned content can supply native controls beyond buttons and inputs.
      await page.locator(".td-palette__list").evaluate((list) => {
        const owned = document.createElement("section");
        owned.setAttribute("aria-label", "Owned controls");
        owned.innerHTML = `
          <button tabindex="-2">Excluded button</button>
          <input aria-label="Disabled input" disabled>
          <input type="hidden">
          <fieldset disabled><input aria-label="Disabled by fieldset"></fieldset>
          <div hidden><button>Hidden ancestor</button></div>
          <div aria-hidden="true"><button>Aria hidden ancestor</button></div>
          <div inert><button>Inert ancestor</button></div>
          <div style="display:none"><input aria-label="Display none ancestor"></div>
          <div style="visibility:hidden"><button>Invisible ancestor</button></div>
          <details><summary>Owned disclosure</summary><button>Collapsed content</button></details>
          <a href="#owned">Owned link</a>
          <textarea aria-label="Owned textarea"></textarea>
          <select aria-label="Owned native select"><option>First</option></select>
          <div tabindex="0" role="button">Owned custom control</div>`;
        list.append(owned);
      });
      await assertTabCycle(page, [
        input,
        clear,
        filter,
        scope,
        folder,
        page.getByText("Owned disclosure", { exact: true }),
        page.getByRole("link", { name: "Owned link" }),
        page.getByRole("textbox", { name: "Owned textarea" }),
        page.getByRole("combobox", { name: "Owned native select" }),
        page.getByRole("button", { name: "Owned custom control" }),
        next,
      ]);
      const ownedControl = page.getByRole("button", { name: "Owned custom control" });
      await ownedControl.focus();
      await ownedControl.evaluate((node) =>
        node.addEventListener(
          "keydown",
          (event) => {
            if (event.key === "Tab") event.preventDefault();
          },
          { once: true },
        ),
      );
      await page.keyboard.press("Tab");
      await assertFocused(ownedControl, "The palette respects Tab handled by an owned control");
      await page.keyboard.press("Escape");
      assert.equal(await page.getByRole("dialog").count(), 0);
      await assertFocused(opener, "Escape restores the opener");

      await page.goto(
        `${server.resolvedUrls.local[0]}${scene}?keyboard&locale=${locale}&roots=none`,
      );
      await opener.click();
      await input.fill("");
      assert.equal(await scope.isDisabled(), true);
      await assertTabCycle(page, [input, filter, folder, next]);
      for (const query of ["@ ", ">zzzz-no-matching-command"]) {
        await input.fill(query);
        assert.equal(await page.locator(".td-palette__item").count(), 0);
        await assertTabCycle(page, [input, clear, filter]);
      }
      await page.keyboard.press("Escape");
      await assertFocused(opener, "Empty results still restore the opener");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

async function afterScroll(page) {
  // Chromium can dispatch events for a new hit target after the scroll is painted.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

test("long search qualifiers track the caret without painting over IME composition", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
    await page.goto(`${server.resolvedUrls.local[0]}${scene}?keyboard&locale=zh-CN`);
    await page.getByRole("button", { name: "Open command palette" }).click();
    const input = page.getByRole("combobox");
    await input.fill("> " + "folder 目录 ".repeat(24) + "@id:page.welcome");
    await page.evaluate(() => document.fonts.ready);
    const display = page.locator(".td-search__query-display");
    const value = display.locator(".td-search__query-value");
    assert.equal(await value.textContent(), "page.welcome");
    for (const key of ["End", "Home", "End"]) {
      await input.press(key);
      await afterScroll(page);
      const scroll = await input.evaluate((node) => node.scrollLeft);
      assert.equal(scroll > 0, key === "End");
      const offset = await display.evaluate((node) => node.scrollLeft);
      assert.ok(Math.abs(scroll - offset) <= 1, `${key}: input ${scroll}, highlight ${offset}`);
      if (key === "End") {
        const bounds = await input.boundingBox();
        const suffix = await value.boundingBox();
        assert.ok(suffix.x >= bounds.x && suffix.x + suffix.width <= bounds.x + bounds.width + 1);
      }
    }
    await input.dispatchEvent("compositionstart", { data: "中" });
    assert.equal(await display.isVisible(), false, "Only the native input paints IME text");
    await input.dispatchEvent("compositionend", { data: "中" });
    await afterScroll(page);
    assert.ok(await value.isVisible());
    await assertFocused(input, "Composition keeps native field focus");
  } finally {
    await browser.close();
  }
});

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 500, height: 480 },
]) {
  const size = `${viewport.width}x${viewport.height}`;
  for (const [name, verify] of [
    [
      "keeps arrow selection while results scroll under a stationary pointer",
      assertPointerSelection,
    ],
    ["reveals the selected row when a query replaces results at the same index", assertQueryReveal],
  ]) {
    test(`command palette ${name} at ${size}`, async () => {
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport });
        page.setDefaultTimeout(10_000);
        await page.goto(`${server.resolvedUrls.local[0]}${scene}?keyboard&locale=en-US`);
        await page.getByRole("button", { name: "Open command palette", exact: true }).click();
        await page.getByRole("dialog").evaluate(async (node) => {
          await Promise.all(node.getAnimations().map((animation) => animation.finished));
        });
        const input = page.getByRole("combobox");
        await assertFocused(input, "The search input owns keyboard navigation");
        const list = page.getByRole("listbox");
        assert.ok((await list.getByRole("option").count()) > 30);
        await verify(page, input, list);
      } finally {
        await browser.close();
      }
    });
  }
}

async function resultIsVisible(list, result) {
  const bounds = await list.boundingBox();
  const row = await result.boundingBox();
  return row.y >= bounds.y - 1 && row.y + row.height <= bounds.y + bounds.height + 1;
}

test("filter completions stay readable and selectable in short and narrow palettes", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    await page.goto(`${server.resolvedUrls.local[0]}${scene}?keyboard&locale=zh-CN`);
    await page.getByRole("button", { name: "Open command palette" }).click();
    const input = page.getByRole("combobox");
    await input.fill(">@category:");
    const list = page.locator(".td-search__completions");
    const selected = list.getByRole("option", { selected: true });
    for (const [width, height] of [
      [640, 360],
      [360, 640],
    ]) {
      await page.setViewportSize({ width, height });
      await input.press("ArrowUp");
      await afterScroll(page);
      await assertFocused(input, "The search field owns completion navigation");
      assert.equal(
        await input.getAttribute("aria-activedescendant"),
        await selected.getAttribute("id"),
      );
      assert.ok((await selected.textContent()).includes("端口转发"));
      assert.ok(await resultIsVisible(list, selected), "Wrapped selection is inside the popup");
      const geometry = await list.evaluate((node) => ({
        left: node.getBoundingClientRect().left,
        right: node.getBoundingClientRect().right,
        overflow: node.scrollWidth - node.clientWidth,
      }));
      assert.ok(geometry.left >= 0 && geometry.right <= width && geometry.overflow <= 1);
      assert.ok(
        await selected.evaluate((node) => {
          const { x, width, bottom } = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(x + width / 2, bottom - 2));
        }),
        "The dialog does not clip the active option",
      );
      await input.press("ArrowDown");
      await afterScroll(page);
      assert.ok(await resultIsVisible(list, selected));
    }
    await input.press("ArrowUp");
    await page.setViewportSize({ width: 640, height: 360 });
    await afterScroll(page);
    assert.ok(await resultIsVisible(list, selected), "Resizing preserves the active row");
    await input.press("Enter");
    assert.equal(await input.inputValue(), '>@category:"Port Forwarding" ');
    assert.equal(await list.count(), 0);
    await assertFocused(input, "Accepting a completion keeps the palette open");
  } finally {
    await browser.close();
  }
});

async function assertPointerSelection(page, input, list) {
  const selected = list.getByRole("option", { selected: true });
  const bounds = await list.boundingBox();
  const x = bounds.x + 45;
  const y = bounds.y + Math.floor(bounds.height * 0.36);
  const hitIndex = (clientX, clientY) =>
    page.evaluate(
      ([x, y]) =>
        document.elementFromPoint(x, y)?.closest("[data-result-index]")?.dataset.resultIndex,
      [clientX, clientY],
    );
  await page.mouse.move(x, y);
  await afterScroll(page);
  const start = Number(await hitIndex(x, y));
  assert.equal(await selected.getAttribute("data-result-index"), String(start));
  const startScroll = await list.evaluate((node) => node.scrollTop);

  for (let step = 1; step <= 30; step++) {
    await page.keyboard.press("ArrowDown");
    await afterScroll(page);
    assert.equal(
      await selected.getAttribute("data-result-index"),
      String(start + step),
      `ArrowDown ${step}`,
    );
    assert.equal(
      await input.getAttribute("aria-activedescendant"),
      await selected.getAttribute("id"),
    );
    assert.ok(
      await resultIsVisible(list, selected),
      `ArrowDown ${step} keeps the selected row visible`,
    );
  }
  assert.ok((await list.evaluate((node) => node.scrollTop)) > startScroll);
  await assertFocused(input, "Arrow navigation retains input focus");
  const underPointer = await hitIndex(x + 5, y);
  assert.ok(underPointer && underPointer !== String(start + 30));
  await page.mouse.move(x + 5, y);
  await afterScroll(page);
  assert.equal(
    await selected.getAttribute("data-result-index"),
    underPointer,
    "Pointer motion resumes selection",
  );

  await input.fill(">@id:page.welcome,page.about");
  const about = list.getByRole("option", { name: /^About\b/ });
  const welcome = list.getByRole("option", { name: /^Welcome\b/ });
  await welcome.hover();
  assert.equal(await welcome.getAttribute("aria-selected"), "true");
  await page.keyboard.press("ArrowDown");
  await afterScroll(page);
  assert.equal(await about.getAttribute("aria-selected"), "true");
  assert.ok(await resultIsVisible(list, welcome));
  // Click at the current pointer location without dispatching another mouse move.
  await page.mouse.down();
  await page.mouse.up();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.getByLabel("Active page").textContent(), "page:welcome");
}

async function assertQueryReveal(page, input, list) {
  const selected = list.getByRole("option", { selected: true });
  const bounds = await list.boundingBox();
  await page.mouse.move(bounds.x - 4, bounds.y + 10);
  const original = await selected.textContent();
  await list.evaluate((node) => (node.scrollTop = 800));
  await afterScroll(page);
  assert.equal(await list.evaluate((node) => node.scrollTop), 800);
  assert.equal(await selected.getAttribute("data-result-index"), "0");
  assert.equal(
    await resultIsVisible(list, selected),
    false,
    "Manual scrolling can hide the selected row",
  );

  await input.fill(">Command");
  await afterScroll(page);
  assert.equal(await selected.getAttribute("data-result-index"), "0");
  assert.notEqual(await selected.textContent(), original);
  assert.equal(
    await input.getAttribute("aria-activedescendant"),
    await selected.getAttribute("id"),
  );
  const scrollTop = await list.evaluate((node) => node.scrollTop);
  assert.ok(
    await resultIsVisible(list, selected),
    `Replacement row at index 0 is clipped at scrollTop ${scrollTop}`,
  );
}

after(async () => {
  if (server)
    await new Promise((resolve, reject) =>
      server.httpServer.close((error) => (error ? reject(error) : resolve())),
    );
  if (output) await rm(output, { recursive: true, force: true });
});

async function assertLayout(page, label) {
  const geometry = await page.evaluate(() => {
    const palette = document.querySelector(".td-palette");
    const field = document.querySelector(".td-palette__input");
    const input = document.querySelector('input[role="combobox"]');
    const list = document.querySelector(".td-palette__list");
    const rect = (node) => {
      const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    };
    return {
      palette: rect(palette),
      field: rect(field),
      input: rect(input),
      list: rect(list),
      controls: [...field.querySelectorAll(":scope > button")].map(rect),
      viewport: { width: innerWidth, height: innerHeight },
      scrollWidth: palette.scrollWidth,
      clientWidth: palette.clientWidth,
    };
  });
  const { palette, field, input, list, controls, viewport } = geometry;
  const message = `${label}\n${JSON.stringify(geometry)}`;
  assert.ok(Math.abs(field.height - 40) <= 1, `Search row keeps its 40px height. ${message}`);
  assert.ok(palette.x >= 0 && palette.right <= viewport.width, message);
  assert.ok(palette.y >= 0 && palette.bottom <= viewport.height, message);
  assert.ok(field.x >= palette.x && field.right <= palette.right, message);
  assert.ok(input.width > 20 && input.x >= field.x && input.right <= field.right, message);
  assert.ok(input.y >= field.y && input.bottom <= field.bottom, message);
  assert.ok(list.y >= field.bottom && list.bottom <= palette.bottom + 1, message);
  assert.ok(geometry.scrollWidth <= geometry.clientWidth + 1, message);
  for (const control of controls) {
    assert.ok(
      control.width > 0 && control.x >= input.right && control.right <= field.right,
      message,
    );
    assert.ok(control.y >= field.y && control.bottom <= field.bottom, message);
  }
}

test("command palette keeps typed input bounded with production styles and keyboard behavior", async () => {
  const browser = await chromium.launch();
  try {
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 360, height: 640 },
      { width: 640, height: 360 },
    ]) {
      for (const theme of ["dark", "light"]) {
        const page = await browser.newPage({ viewport });
        page.setDefaultTimeout(10_000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${server.resolvedUrls.local[0]}${scene}`);
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await page.getByRole("button", { name: "Open command palette", exact: true }).click();
        const input = page.getByRole("combobox");
        await input.waitFor();
        // Let the production entrance animation finish before comparing bounds.
        await page.getByRole("dialog").evaluate(async (node) => {
          await Promise.all(node.getAnimations().map((animation) => animation.finished));
        });
        for (const query of [
          ">settings",
          ">h",
          ">zzzz-no-matching-command",
          ">" + "h".repeat(4095),
          "h",
          "% hello",
          "@ host",
          ">welcome",
        ]) {
          await input.fill(query.slice(0, -1));
          await input.pressSequentially(query.slice(-1));
          assert.equal(await input.inputValue(), query);
          assert.equal(await input.evaluate((node) => node === document.activeElement), true);
          await assertLayout(
            page,
            `chromium ${viewport.width}x${viewport.height} ${theme} ${query.slice(0, 40)}`,
          );
          if (query === ">settings") {
            assert.ok(
              await page.getByRole("option", { name: "Settings Preferences", exact: true }).count(),
            );
          }
          if (query === ">zzzz-no-matching-command") {
            assert.equal(await page.locator(".td-palette__list [role=option]").count(), 0);
          }
          if (query === ">h") {
            const selected = await input.getAttribute("aria-activedescendant");
            await input.press("ArrowDown");
            assert.notEqual(await input.getAttribute("aria-activedescendant"), selected);
          }
        }
        await page.getByRole("button", { name: "Clear search", exact: true }).click();
        assert.equal(await input.inputValue(), "");
        await assertLayout(page, "cleared search");
        await input.fill(">welcome");
        await input.press("ArrowDown");
        assert.ok(await page.getByRole("option", { selected: true }).count());
        await input.press("Enter");
        assert.equal(await page.getByRole("dialog").count(), 0);
        assert.equal(await page.getByLabel("Active page").textContent(), "page:welcome");
        assert.equal(
          await page
            .getByRole("button", { name: "Open command palette", exact: true })
            .evaluate((node) => node === document.activeElement),
          true,
        );
        await page.getByRole("button", { name: "Open command palette", exact: true }).click();
        await page.getByRole("combobox").fill(">settings");
        await page.getByRole("combobox").press("Escape");
        assert.equal(await page.getByRole("dialog").count(), 0);
        assert.deepEqual(errors, []);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
