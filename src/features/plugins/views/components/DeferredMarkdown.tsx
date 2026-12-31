import { deferredRenderer } from "@/lib/panels/state/deferredRenderer";

/** Link handling stays with the calling window, including restricted settings views. */
export const DeferredMarkdown = deferredRenderer(() =>
  import("./PluginMarkdownView").then((module) => module.PluginMarkdownView),
);
