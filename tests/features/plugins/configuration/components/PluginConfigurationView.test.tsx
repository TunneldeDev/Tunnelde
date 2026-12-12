import { SettingsNavigation } from "@/features/settings/components/SettingsNavigation";
import { pluginNavigation } from "@/features/settings/data/pluginNavigation";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { ConfigurationFormView } from "@/features/plugins/configuration/components/ConfigurationFormView";
import { PluginConfigurationSectionView } from "@/features/plugins/configuration/components/PluginConfigurationSectionView";
import type {
  ConfigurationPlugin,
  ConfigurationServices,
} from "@/features/plugins/configuration/data/services";
import type { ConfigurationSnapshot } from "@/lib/extensions/contracts/configuration/document";

vi.mock("@/store/plugins", () => {
  throw new Error("Configuration view imported main plugin owner");
});
vi.mock("@/store/ui/dialogs", () => {
  throw new Error("Configuration view imported main consent owner");
});
vi.mock("@/lib/api/plugins/configuration", () => {
  throw new Error("Configuration view imported direct native client");
});
vi.mock("@/lib/events/native", () => {
  throw new Error("Configuration view imported native event singleton");
});
vi.mock("@tauri-apps/api/core", () => {
  throw new Error("Configuration view imported direct native invoke");
});
const schema: ConfigurationSnapshot["schema"] = {
  version: 1,
  groups: [{ id: "general", title: "General" }],
  fields: [
    {
      id: "name",
      group: "general",
      title: "Display name",
      schema: { type: "string", maxLength: 32 },
      default: "original",
    },
    {
      id: "count",
      group: "general",
      title: "Count",
      schema: { type: "integer", minimum: 0, maximum: 10 },
      default: 0,
    },
  ],
};
const plugin: ConfigurationPlugin = {
  id: "example",
  name: "Example",
  fingerprint: "package",
  configuration: schema,
};
const snapshot = (revision = "initial"): ConfigurationSnapshot => ({
  schema,
  schemaDigest: "digest",
  revision,
  storedVersion: null,
  storedDigest: null,
  status: "ready",
  values: { name: "original", count: 0 },
});
function fixture() {
  const captured = new Map<string, unknown>();
  let changed: Parameters<ConfigurationServices["observe"]>[0] | undefined;
  const services: ConfigurationServices = {
    client: {
      get: vi.fn(async () => snapshot()),
      update: vi.fn(async () => snapshot("saved")),
      migrate: vi.fn(async () => snapshot("migrated")),
      restore: vi.fn(async () => snapshot("restored")),
      backups: vi.fn(async () => []),
      deleteBackup: vi.fn(async () => {}),
    },
    observe: vi.fn(async (listener) => {
      changed = listener;
    }),
    useViewState<T>(key: string, initial: T) {
      const [value, setValue] = useState<T>(() =>
        captured.has(key) ? (captured.get(key) as T) : initial,
      );
      captured.set(key, value);
      return [value, setValue];
    },
    useBusyGuard: vi.fn(),
    confirm: vi.fn(),
  };
  const mount = (visible = true) =>
    render(
      <ConfigurationFormView plugin={plugin} query="" visible={visible} services={services} />,
    );
  return { services, captured, mount, changed: () => changed };
}
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe("configuration owner-independent renderer and captured CAS drafts", () => {
  it("retains a dirty draft and its original revision when a remount observes a newer saved document", async () => {
    const owner = fixture();
    const view = owner.mount();
    await screen.findByLabelText("Display name");
    expect(document.getElementById("settings-plugin-configuration-example-general")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "my draft" } });
    view.unmount();
    vi.mocked(owner.services.client.get).mockResolvedValueOnce({
      ...snapshot("external"),
      values: { name: "external", count: 9 },
    });
    owner.mount();
    await waitFor(() => expect(owner.services.useBusyGuard).toHaveBeenLastCalledWith(false));
    expect(screen.getByLabelText("Display name")).toHaveProperty("value", "my draft");
    expect(screen.getByText(i18n.t("configuration.outdated"))).toBeTruthy();
    vi.mocked(owner.services.client.update).mockRejectedValueOnce({
      code: "validation",
      message: "configuration.conflict",
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(owner.services.client.update).toHaveBeenCalledWith("example", "package", {
      expectedRevision: "initial",
      schemaDigest: "digest",
      values: { name: "my draft", count: 0 },
    });
    expect(screen.getByLabelText("Display name")).toHaveProperty("value", "my draft");
    expect(screen.getByRole("alert").textContent).toContain("changed since");
  });

  it("subscribes before its first read and ignores unrelated configuration notices", async () => {
    const owner = fixture();
    const view = owner.mount();
    await screen.findByLabelText("Display name");
    expect(vi.mocked(owner.services.observe).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(owner.services.client.get).mock.invocationCallOrder[0]!,
    );
    act(() => owner.changed()?.({ pluginId: "other", revision: "outside" }));
    expect(screen.queryByText(i18n.t("configuration.outdated"))).toBeNull();
    act(() => owner.changed()?.({ pluginId: "example", revision: "new" }));
    expect(screen.getByText(i18n.t("configuration.outdated"))).toBeTruthy();
    const signal = vi.mocked(owner.services.observe).mock.calls[0]![1];
    view.unmount();
    expect(signal.aborted).toBe(true);
  });

  it("preserves section query and open-group drafts through capture without automatically saving", async () => {
    const owner = fixture();
    const mount = () =>
      render(<PluginConfigurationSectionView plugins={[plugin]} services={owner.services} />);
    const view = mount();
    expect(owner.services.client.get).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Example"));
    await screen.findByLabelText("Display name");
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "section draft" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Search plugin settings" }), {
      target: { value: "@id:name" },
    });
    view.unmount();
    mount();
    await waitFor(() => expect(owner.services.client.get).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("textbox", { name: "Search plugin settings" })).toHaveProperty(
      "value",
      "@id:name",
    );
    expect(screen.getByLabelText("Display name")).toHaveProperty("value", "section draft");
    expect(screen.queryByRole("spinbutton", { name: "Count" })).toBeNull();
    expect(owner.services.client.update).not.toHaveBeenCalled();
  });

  it("keeps migration behind owner confirmation and denies a confirmation after the form is hidden", async () => {
    const owner = fixture();
    vi.mocked(owner.services.client.get).mockResolvedValueOnce({
      ...snapshot("old"),
      status: "migrationRequired",
    });
    const view = owner.mount();
    await screen.findByText(/needs migration/);
    fireEvent.click(screen.getByRole("button", { name: "Migrate configuration" }));
    expect(owner.services.client.migrate).not.toHaveBeenCalled();
    view.rerender(
      <ConfigurationFormView plugin={plugin} query="" visible={false} services={owner.services} />,
    );
    await act(async () => vi.mocked(owner.services.confirm).mock.calls[0]![0].onConfirm());
    expect(owner.services.client.migrate).not.toHaveBeenCalled();
  });

  it("deletes a backup under its captured CAS without discarding pending field edits", async () => {
    const owner = fixture();
    vi.mocked(owner.services.client.backups).mockResolvedValue([
      {
        id: "backup",
        createdAt: "2026-11-21T00:00:00Z",
        reason: "migration",
        document: {
          revision: "old",
          schemaVersion: 1,
          schemaDigest: "digest",
          values: { name: "old" },
        },
      },
    ]);
    owner.mount();
    await screen.findByLabelText("Display name");
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "retain me" } });
    fireEvent.click(screen.getByText("Configuration backups", { exact: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(owner.services.client.deleteBackup).not.toHaveBeenCalled();
    await act(async () => vi.mocked(owner.services.confirm).mock.calls[0]![0].onConfirm());
    expect(owner.services.client.deleteBackup).toHaveBeenCalledWith("example", "package", {
      expectedRevision: "initial",
      schemaDigest: "digest",
      backupId: "backup",
    });
    expect(screen.getByLabelText("Display name")).toHaveProperty("value", "retain me");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });
});

it("opens a selected plugin and group without starting code and retains drafts when changing groups", async () => {
  const owner = fixture();
  const groupedSchema = {
    ...schema,
    groups: [...schema.groups, { id: "extra", title: "Extra" }],
    fields: [
      ...schema.fields,
      {
        id: "flag",
        group: "extra",
        title: "Flag",
        default: false,
        schema: { type: "boolean" as const },
      },
    ],
  };
  const groupedPlugin = { ...plugin, configuration: groupedSchema };
  vi.mocked(owner.services.client.get).mockResolvedValue({
    ...snapshot(),
    schema: groupedSchema,
    values: { ...snapshot().values, flag: false },
  });
  const view = render(
    <PluginConfigurationSectionView
      plugins={[groupedPlugin]}
      services={owner.services}
      selection={{ pluginId: plugin.id, groupId: "general" }}
    />,
  );
  await screen.findByLabelText("Display name");
  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "retained" } });
  expect(screen.queryByRole("region", { name: "Extra" })).toBeNull();
  view.rerender(
    <PluginConfigurationSectionView
      plugins={[groupedPlugin]}
      services={owner.services}
      selection={{ pluginId: plugin.id, groupId: "extra" }}
    />,
  );
  expect(screen.getByRole("region", { name: "Extra" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "General" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(owner.services.client.update).toHaveBeenCalledWith(
      plugin.id,
      plugin.fingerprint,
      expect.objectContaining({ values: { name: "retained", count: 0, flag: false } }),
    ),
  );
});

it("shows plugins without declared settings and automatically opens matching search results", async () => {
  const owner = fixture();
  const view = render(
    <PluginConfigurationSectionView
      plugins={[{ ...plugin, configuration: undefined }]}
      services={owner.services}
      selection={{ pluginId: plugin.id }}
    />,
  );
  expect(screen.getByText(i18n.t("configuration.noSettings"))).toBeTruthy();
  expect(owner.services.client.get).not.toHaveBeenCalled();
  view.rerender(
    <PluginConfigurationSectionView
      plugins={[plugin]}
      services={owner.services}
      query="@id:count"
    />,
  );
  await screen.findByLabelText("Count");
  expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull();
});

it("updates navigation, forms, descriptions, enum labels and search live while retaining the dirty draft and CAS", async () => {
  const owner = fixture();
  const localizedSchema: ConfigurationSnapshot["schema"] = {
    ...schema,
    fields: [
      ...schema.fields,
      {
        id: "indentation",
        group: "general",
        title: "Indentation",
        description: "Choose indentation",
        default: "editor",
        schema: { type: "string", maxLength: 32, enum: ["editor", "tabs"] },
      },
    ],
  };
  const localizedPlugin: ConfigurationPlugin = {
    ...plugin,
    configuration: localizedSchema,
    localization: {
      version: 1,
      locales: {
        "zh-CN": {
          configuration: {
            groups: { general: { title: "通用" } },
            fields: {
              name: { title: "显示名称", description: "<b>名称说明</b>" },
              indentation: {
                title: "缩进",
                description: "选择缩进方式",
                enumLabels: { editor: "遵循编辑器", tabs: "制表符" },
              },
            },
          },
        },
      },
    },
  };
  vi.mocked(owner.services.client.get).mockResolvedValue({
    ...snapshot("original-revision"),
    schema: localizedSchema,
    values: { ...snapshot().values, indentation: "editor" },
  });
  function Navigation() {
    const { t, i18n } = useTranslation();
    return (
      <SettingsNavigation
        depth="3"
        activeId={"settings-plugin-configuration-" + plugin.id}
        nodes={[
          {
            id: "plugins",
            label: t("settings.plugins"),
            onSelect: vi.fn(),
            children: pluginNavigation({
              plugins: [{ ...localizedPlugin, enabled: false }],
              sources: [],
              t,
              locale: i18n.language,
              onAnchor: vi.fn(),
              onPlugin: vi.fn(),
            }),
          },
        ]}
      />
    );
  }
  const view = render(
    <>
      <Navigation />
      <PluginConfigurationSectionView plugins={[localizedPlugin]} services={owner.services} />
    </>,
  );
  fireEvent.click(screen.getByText("Example", { selector: "strong" }));
  const input = await screen.findByLabelText("Display name");
  fireEvent.change(input, { target: { value: "retained draft" } });
  const selected = screen.getByRole("button", { name: "Indentation" });
  await act(async () => i18n.changeLanguage("zh-CN"));
  expect(screen.getByRole("button", { name: "通用" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "通用" })).toBeTruthy();
  expect(screen.getByLabelText("显示名称")).toBe(input);
  expect(input).toHaveProperty("value", "retained draft");
  expect(screen.getByText("<b>名称说明</b>").querySelector("b")).toBeNull();
  expect(screen.getByText("选择缩进方式")).toBeTruthy();
  expect(screen.getByRole("button", { name: "缩进" })).toBe(selected);
  expect(selected.textContent).toContain("遵循编辑器");
  fireEvent.click(selected);
  fireEvent.click(screen.getByRole("option", { name: "制表符" }));
  fireEvent.change(screen.getByRole("textbox", { name: i18n.t("configuration.search") }), {
    target: { value: "制表符" },
  });
  expect(screen.getByRole("button", { name: "缩进" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "显示名称" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: i18n.t("configuration.search") }), {
    target: { value: "" },
  });
  await act(async () => i18n.changeLanguage("en-US"));
  expect(screen.getByLabelText("Display name")).toBe(input);
  expect(screen.getByRole("button", { name: "Indentation" }).textContent).toContain("tabs");
  expect(owner.services.client.get).toHaveBeenCalledTimes(1);
  expect(owner.services.client.update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(owner.services.client.update).toHaveBeenCalledWith(plugin.id, plugin.fingerprint, {
      expectedRevision: "original-revision",
      schemaDigest: "digest",
      values: { name: "retained draft", count: 0, indentation: "tabs" },
    }),
  );
  view.unmount();
});
