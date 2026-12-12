import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n/i18n";
import { pluginFailure } from "@/lib/plugins/runtime/errors";

afterEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe.each(["en-US", "zh-CN"])("plugin startup errors in %s", (language) => {
  it("keeps dependency identity, version and original detailed runtime errors", async () => {
    await i18n.changeLanguage(language);
    const missing = pluginFailure({
      code: "validation",
      message: "plugin.activation.missingDependency",
      details: { id: "shared" },
    });
    expect(missing).toContain("shared");
    const mismatch = pluginFailure({
      code: "validation",
      message: "plugin.activation.incompatibleDependency",
      details: { id: "shared", required: "^2.0", installed: "1.0.0" },
    });
    for (const value of ["shared", "^2.0", "1.0.0"]) expect(mismatch).toContain(value);
    const context = pluginFailure({
      code: "validation",
      message: "plugin.engine.unsupported",
      details: {
        pluginVersion: "1.0.0",
        hostVersion: "0.33.0",
        required: ">=0.34.0",
        activation: { pluginId: "shared", stage: "preflight" },
      },
    });
    for (const value of ["shared", "1.0.0", "0.33.0", ">=0.34.0"]) expect(context).toContain(value);
  });
  it("preserves structured UI SDK version requirements", async () => {
    await i18n.changeLanguage(language);
    const message = pluginFailure({
      code: "validation",
      message: "plugin.frontend.sdkUnsupported",
      details: { required: "^2.0.0", available: "0.1.0" },
    });
    expect(message).toContain("^2.0.0");
    expect(message).toContain("0.1.0");
    expect(pluginFailure(new Error("plugin.frontend.sdkUnsupported"))).toBe(
      i18n.t("plugin.frontend.sdkUnsupported"),
    );
  });
  it("explains exact version requirements and supports errors from older hosts", async () => {
    await i18n.changeLanguage(language);
    const details = { pluginVersion: "1.8.1", hostVersion: "0.32.0-beta.6", required: ">=0.33.0" };
    const message = pluginFailure({
      code: "validation",
      message: "plugin.engine.unsupported",
      details,
    });
    for (const value of Object.values(details)) expect(message).toContain(value);
    expect(message).not.toContain("plugin.engine.unsupported");
    expect(pluginFailure(new Error("plugin.engine.unsupported"))).toBe(
      i18n.t("pluginErrors.hostVersionUnsupported"),
    );
    expect(
      pluginFailure({
        code: "validation",
        message: "plugin.engine.unsupported",
        details: { hostVersion: 42 },
      }),
    ).toBe(i18n.t("pluginErrors.hostVersionUnsupported"));
  });
  it("localizes keys carried by both IPC rejections and plugin status", async () => {
    await i18n.changeLanguage(language);
    for (const message of [
      "node.required",
      "node.incompatible",
      "plugin.api.invalidStorage",
      "plugin.api.busy",
      "plugin.bus.invalid",
      "plugin.bus.unavailable",
      "plugin.bus.limit",
      "plugin.bus.receiveBusy",
      "plugin.activation.failed",
      "plugin.activation.cleanupFailed",
      "plugin.activation.closed",
    ] as const) {
      expect(i18n.exists(message)).toBe(true);
      expect(pluginFailure(new Error(message))).toBe(i18n.t(message));
      expect(pluginFailure({ code: "validation", message })).toBe(i18n.t(message));
      expect(pluginFailure(new Error(`plugin.error: ${message}`))).toBe(i18n.t(message));
      expect(pluginFailure({ code: "validation", message: `plugin.api.frontend:${message}` })).toBe(
        i18n.t(message),
      );
    }
  });

  it("preserves specific failures rather than replacing them with field validation", async () => {
    await i18n.changeLanguage(language);
    expect(pluginFailure({ code: "validation", message: "plugin.spawn: executable missing" })).toBe(
      `${i18n.t("pluginErrors.spawn")}: executable missing`,
    );
    expect(pluginFailure(new Error("plugin.error: Invalid saved configuration"))).toBe(
      "Invalid saved configuration",
    );
    expect(pluginFailure(new Error("plugin.error: plugin exited"))).toBe(
      i18n.t("pluginErrors.exited"),
    );
    expect(pluginFailure(new Error("plugin.timeout"))).toBe(i18n.t("pluginErrors.timeout"));
  });
});
