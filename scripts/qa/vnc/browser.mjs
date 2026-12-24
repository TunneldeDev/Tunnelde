import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build, preview } from "vite";

export async function startVncScene() {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const scene = "scripts/qa/vnc/index.html";
  await mkdir(join(root, ".tmp"), { recursive: true });
  const output = await mkdtemp(join(root, ".tmp/vnc-layout-"));
  let server;
  let browser;
  const close = async () => {
    if (browser) await browser.close();
    if (server)
      await new Promise((resolve, reject) =>
        server.httpServer.close((error) => (error ? reject(error) : resolve())),
      );
    await rm(output, { recursive: true, force: true });
  };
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
      preview: { host: "127.0.0.1", strictPort: false },
    });
    browser = await chromium.launch();
    return { browser, url: `${server.resolvedUrls.local[0]}${scene}`, close };
  } catch (error) {
    await close();
    throw error;
  }
}
