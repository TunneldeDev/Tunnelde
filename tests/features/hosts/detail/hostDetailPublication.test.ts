import "@/i18n/i18n";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { startHostDetailPublication } from "@/features/hosts/detail/publication";
import { hostDetailIds, useHostDetailRegistrations } from "@/features/hosts/detail/registration";
import { useWorkspace } from "@/store/workspace";
import { useHosts } from "@/store/hosts/hosts";
import { usePlugins } from "@/store/plugins";
import { useSettings } from "@/store/preferences/settings";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import type { Host } from "@/lib/api/types";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { HostDetailModel } from "@/features/hosts/detail/model";
const h = (id: string): Host => ({
  id,
  name: id,
  host: id + ".invalid",
  port: 22,
  username: "dev",
  authMethod: "password",
  keyPath: null,
  groupId: null,
  favorite: false,
  color: null,
  tags: [],
  note: null,
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 1,
  updatedAt: 1,
});
const initial = {
  w: useWorkspace.getState(),
  h: useHosts.getState(),
  s: useSettings.getState(),
  p: usePlugins.getState(),
  panels: usePanelWindows.getState(),
};
beforeEach(() => {
  useWorkspace.setState({ ...initial.w, tabs: [], panes: [] });
  useHosts.setState({
    ...initial.h,
    hosts: [
      {
        ...h("a"),
        password: "DO-NOT-TRANSPORT",
        connectionRoute: { secret: "DO-NOT-TRANSPORT" },
      } as Host,
      h("b"),
    ],
  });
  usePlugins.setState({ items: [] });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, uiProviders: {} } });
  useHostDetailRegistrations.setState({ entries: new Map() });
  usePanelWindows.setState({
    windowId: "main",
    snapshot: { windows: [], panels: [], transfers: [] },
  });
});
afterEach(() => {
  useWorkspace.setState(initial.w);
  useHosts.setState(initial.h);
  useSettings.setState(initial.s);
  usePlugins.setState(initial.p);
  usePanelWindows.setState(initial.panels);
  useHostDetailRegistrations.setState({ entries: new Map() });
});
const drain = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
it("publishes only this host and deduplicates unchanged detail models", async () => {
  useWorkspace.getState().openHost(h("a"));
  const [id] = hostDetailIds();
  usePanelWindows.setState({
    snapshot: {
      windows: [],
      panels: [],
      transfers: [],
      hostPages: [{ panelId: id!, allowMove: true }],
    },
  });
  const models: HostDetailModel[] = [];
  const control = vi.fn(async (command: { action: string; model?: HostDetailModel }) => {
    if (command.action === "publishModel") models.push(command.model!);
    return "publisher";
  });
  const failure = vi.fn();
  const publication = startHostDetailPublication(
    { control } as unknown as PanelWindowClient,
    () => ({ appearance: DEFAULT_SETTINGS, language: "en-US", platform: "macos" }),
    failure,
  );
  await drain();
  expect(failure).not.toHaveBeenCalled();
  expect(models).toHaveLength(1);
  expect(JSON.stringify(models)).not.toContain("DO-NOT-TRANSPORT");
  expect(models[0]!.detail.host?.id).toBe("a");
  publication.refresh();
  await drain();
  expect(models).toHaveLength(1);
  useHosts.setState({ hosts: [h("b")] });
  await drain();
  expect(models.at(-1)!.detail.host).toBeNull();
  expect(models.at(-1)!.detail.target).toBeNull();
  useWorkspace.setState({ tabs: [] });
  hostDetailIds();
  await drain();
  publication.dispose();
});
