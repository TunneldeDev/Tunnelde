import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import i18n, { setLanguage } from "@/i18n/i18n";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { useQuickAccess } from "@/store/quickAccess";
import { usePlugins } from "@/store/plugins";
import { useSettings } from "@/store/preferences/settings";
import { useWorkspace } from "@/store/workspace";
import { useEditors } from "@/store/editors";

beforeEach(async () => {
  await setLanguage("zh-CN");
  useQuickAccess.setState({ query: ">connection.methods" });
  usePlugins.setState({ items: [] });
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useWorkspace.setState({ tabs: [], activeId: null });
  useEditors.setState({ entries: {} });
});

afterEach(async () => {
  await act(() => setLanguage("en-US"));
});

it("shows a localized category without a prefix for the connection methods command", async () => {
  render(<CommandPalette />);
  expect(screen.getByRole("option", { name: "连接方式 应用" })).toBeTruthy();
  expect(screen.queryByText(/Category:/)).toBeNull();
  await act(() => setLanguage("en-US"));
  expect(screen.getByRole("option", { name: "Connection methods Application" })).toBeTruthy();
});

it("inserts canonical category queries from the localized filter menu and completions", async () => {
  render(<CommandPalette />);
  const input = screen.getByRole("combobox") as HTMLInputElement;
  fireEvent.change(input, { target: { value: ">" } });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("searchUi.filters") }));
  fireEvent.click(screen.getByRole("menuitem", { name: i18n.t("searchUi.category") }));
  expect(input.value).toBe(">@category:");
  const labels = ["应用", "视图", "偏好设置", "主机", "编辑器", "插件", "端口转发"];
  const tokens = [
    "Application",
    "View",
    "Preferences",
    "Hosts",
    "Editor",
    "Plugins",
    "Port Forwarding",
  ];
  labels.forEach((label, index) => {
    const syntax = `@category:${index === 6 ? '"Port Forwarding"' : tokens[index]}`;
    const suggestion = screen.getByRole("option", { name: `${syntax} ${label}` });
    expect(within(suggestion).getByText(label)).toBeTruthy();
  });
  fireEvent.click(screen.getByRole("option", { name: '@category:"Port Forwarding" 端口转发' }));
  expect(input.value).toBe('>@category:"Port Forwarding" ');
  expect(screen.getByRole("option", { name: /端口转发/ })).toBeTruthy();
  await act(() => setLanguage("en-US"));
  expect(input.value).toBe('>@category:"Port Forwarding" ');
  expect(screen.getByRole("option", { name: /Port Forwarding/ })).toBeTruthy();
  fireEvent.change(input, { target: { value: ">@category:P" } });
  expect(screen.getByRole("option", { name: "@category:Preferences Preferences" })).toBeTruthy();
  await act(() => setLanguage("zh-CN"));
  expect(input.value).toBe(">@category:P");
  expect(screen.getByRole("option", { name: "@category:Preferences 偏好设置" })).toBeTruthy();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(input.value).toBe(">@category:Preferences ");
  expect(useQuickAccess.getState().query).not.toBeNull();
});
