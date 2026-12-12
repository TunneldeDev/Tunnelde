import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { frontendRuntime } from "@/lib/extensions/frontendRuntime";
import { ShadowPluginView } from "@/lib/extensions/runtime/views/ShadowPluginView";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("isolates rendered children and injects declared styles into the shadow root", () => {
  vi.spyOn(frontendRuntime, "assetUrl").mockReturnValue("tauri://plugin/index.css");
  const { container } = render(
    <ShadowPluginView pluginId="sample" styles={["index.css"]} isolated>
      <button>inside</button>
    </ShadowPluginView>,
  );
  const host = container.firstElementChild as HTMLElement;
  expect(host.shadowRoot?.querySelector("button")?.textContent).toBe("inside");
  expect(host.shadowRoot?.querySelector("link[rel=stylesheet]")?.getAttribute("href")).toBe(
    "tauri://plugin/index.css",
  );
  expect(document.querySelector("button")).toBeNull();
  cleanup();
  expect(host.shadowRoot?.querySelector("link")).toBeNull();
});

it("keeps explicit compatibility views in the light DOM", () => {
  const { container } = render(
    <ShadowPluginView pluginId="sample" styles={[]} isolated={false}>
      <button>legacy</button>
    </ShadowPluginView>,
  );
  expect(container.querySelector("button")?.textContent).toBe("legacy");
  expect(container.firstElementChild?.shadowRoot).toBeNull();
});
