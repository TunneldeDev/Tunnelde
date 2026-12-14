import { beforeEach, describe, expect, it } from "vitest";
import { isEditorOnDemandPlugin } from "@/lib/plugins/runtime/onDemand";
import {
  restoreOnLaunchIds,
  setRestoreOnLaunch,
} from "@/lib/plugins/runtime/activationPersistence";
import { plugin } from "../../../fixtures/plugins";

describe("editor plugin runtime classification", () => {
  it("marks Node plugins containing only editor commands and no views as on-demand", () => {
    const editorPlugin = {
      ...plugin,
      views: [],
      commands: [
        {
          id: "format",
          title: "Format",
          editor: { extensions: ["json"], format: true, syntax: false },
        },
      ],
    };
    expect(isEditorOnDemandPlugin(editorPlugin)).toBe(true);
  });

  it("keeps plugins with views, mixed commands or non-Node runtimes out of on-demand classification", () => {
    const editorPlugin = {
      ...plugin,
      views: [],
      commands: [
        {
          id: "format",
          title: "Format",
          editor: { extensions: ["json"], format: true, syntax: false },
        },
      ],
    };
    expect(isEditorOnDemandPlugin({ ...editorPlugin, views: plugin.views })).toBe(false);
    expect(
      isEditorOnDemandPlugin({
        ...editorPlugin,
        commands: [...editorPlugin.commands, { id: "other", title: "Other" }],
      }),
    ).toBe(false);
    expect(isEditorOnDemandPlugin({ ...editorPlugin, runtime: "wasm" })).toBe(false);
  });
});

describe("plugin activation restoration", () => {
  beforeEach(() => localStorage.removeItem("tunnelde.plugins.restore-on-launch"));

  it("persists and removes selected runtime IDs", () => {
    expect(restoreOnLaunchIds()).toBeNull();
    setRestoreOnLaunch("first", true);
    setRestoreOnLaunch("second", true);
    setRestoreOnLaunch("first", false);
    expect(restoreOnLaunchIds()).toEqual(["second"]);
  });
});
