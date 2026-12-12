import { expect, it, vi } from "vitest";
import { createResourceScope } from "@/lib/extensions/resourceScope";
import {
  openScopedLegacyView,
  type FrontendViewOwner,
  type FrontendViewTransport,
} from "@/lib/extensions/runtime/views/frontend";
import type { FrontendContext, FrontendModule } from "@/lib/extensions/uiSdk";

const Component = () => null;
const owner: FrontendViewOwner = {
  pluginId: "legacy",
  runtimeId: "boot:1",
  generation: 1,
  entry: "index.mjs",
  sdkVersion: "0.1.0",
};
const session = { ...owner, token: "child-session" };
function fixture(module: FrontendModule) {
  const transport: FrontendViewTransport = {
    load: vi.fn(async () => module),
    call: vi.fn(async () => null) as unknown as FrontendViewTransport["call"],
    close: vi.fn(async () => {}),
  };
  return transport;
}

it("runs an opted-in legacy activate in a view-scoped registration context", async () => {
  const cleanup = vi.fn();
  let context!: FrontendContext;
  const transport = fixture({
    activate: (next) => {
      context = next;
      next.views.register("main", Component);
      return cleanup;
    },
  });
  const parent = createResourceScope();
  const mounted = await openScopedLegacyView({
    owner,
    viewId: "main",
    parent,
    transport,
    openView: async () => session,
    check: () => {},
  });
  expect(mounted.component).toBe(Component);
  expect(mounted.stateful).toBe(false);
  expect(context).not.toHaveProperty("backgroundTasks");
  expect(() => context.commands.register("singleton", () => null)).toThrow(
    "plugin.frontend.commandUnavailable",
  );
  mounted.dispose();
  expect(cleanup).toHaveBeenCalledOnce();
  expect(parent.signal.aborted).toBe(false);
  parent.dispose();
});

it("refuses to silently drop legacy view state", async () => {
  const transport = fixture({
    activate: (context) => {
      context.views.register("main", Component);
    },
  });
  const parent = createResourceScope();
  await expect(
    openScopedLegacyView({
      owner,
      viewId: "main",
      parent,
      transport,
      openView: async () => session,
      check: () => {},
      state: { value: { draft: "private" } },
    }),
  ).rejects.toThrow("plugin.frontend.viewStateUnavailable");
  expect(transport.load).not.toHaveBeenCalled();
  parent.dispose();
});

it("rejects undeclared legacy view registration instead of activating a singleton", async () => {
  const transport = fixture({
    activate: (context) => {
      context.views.register("other", Component);
    },
  });
  const parent = createResourceScope();
  await expect(
    openScopedLegacyView({
      owner,
      viewId: "main",
      parent,
      transport,
      openView: async () => session,
      check: () => {},
    }),
  ).rejects.toThrow("plugin.frontend.undeclaredContribution");
  expect(transport.close).toHaveBeenCalledOnce();
  parent.dispose();
});
