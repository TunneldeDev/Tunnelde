import { useRef, useState } from "react";
import { useSettingsNavigation } from "@/features/settings/runtime/useSettingsNavigation";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { SettingsPageView } from "@/features/settings/SettingsPageView";
import { fixture, snapshot } from "./navigationFixture";
import { installGeometry, positions } from "./navigationGeometry";
import { deferred } from "../../../fixtures/plugins";

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

function mount(doc = document, scale = 1) {
  installGeometry(doc, scale);
  const owner = fixture();
  const outer = doc.createElement("div");
  const container = doc.createElement("div");
  outer.append(container);
  doc.body.append(outer);
  outer.scrollTop = 73;
  const view = render(<SettingsPageView services={owner.services} />, {
    container,
    baseElement: doc.body,
  });
  const scroller = container.querySelector<HTMLDivElement>(".settings__body")!;
  const navigation = within(container.querySelector<HTMLElement>(".settings__nav-children")!);
  const target = (id: string) => {
    const element = scroller.querySelector<HTMLElement>(`[id="${id}"]`);
    if (!element) throw new Error(`Missing target ${id}`);
    element.style.scrollMarginTop = "12px";
    return element;
  };
  const click = (name: string) => fireEvent.click(navigation.getByRole("button", { name }));
  const at = async (id: string, margin = 12) => {
    await waitFor(() => expect(scroller.scrollTop).toBeCloseTo(positions[id]! - margin));
    expect(outer.scrollTop).toBe(73);
  };
  return { ...owner, ...view, scroller, navigation, target, click, at, outer };
}

it("expands approved security and provider ancestors and scrolls each sidebar destination locally", async () => {
  const page = mount();
  const approved = page.target("settings-plugin-security-approved") as HTMLDetailsElement;
  expect(approved.open).toBe(false);
  page.click("Approved plugins");
  await page.at(approved.id);
  await waitFor(() => expect(page.captured.get("settings:security:approvals")).toBe(true));
  expect(approved.open).toBe(true);
  expect(page.navigation.getAllByRole("button", { name: "Plugin sources" })).toHaveLength(1);

  for (const [label, id] of [
    ["Plugin sources", "settings-plugin-sources"],
    ["Community", "settings-plugin-source-community"],
    [i18n.t("plugins.node.title"), "settings-plugin-node"],
    [i18n.t("settings.nodeStatus"), "settings-plugin-node-status"],
    [i18n.t("settings.nodeActions"), "settings-plugin-node-actions"],
    [i18n.t("providers.terminal"), "settings-plugin-provider-terminal"],
    [i18n.t("providers.fileBrowser"), "settings-plugin-provider-fileBrowser"],
    [i18n.t("providers.hostMounts"), "settings-plugin-mounts"],
  ]) {
    const element = page.target(id!);
    page.scroller.scrollTop = 37;
    page.click(label!);
    await page.at(id!);
    let ancestor = element.parentElement;
    while (ancestor && ancestor !== page.scroller) {
      if (ancestor.tagName === "DETAILS") expect((ancestor as HTMLDetailsElement).open).toBe(true);
      ancestor = ancestor.parentElement;
    }
  }
});

it("waits for deferred plugin and group mounts, repeats navigation and retains dirty drafts", async () => {
  const page = mount();
  const firstRead = deferred<typeof snapshot>();
  vi.mocked(page.configuration.client.get).mockReturnValueOnce(firstRead.promise);
  page.target("settings-plugin-configuration-example");
  page.scroller.scrollTop = 183;
  page.click("Example");
  expect(page.scroller.scrollTop).toBe(183);
  page.click("General options");
  expect(page.scroller.querySelector("#settings-plugin-configuration-example-general")).toBeNull();
  await act(async () => firstRead.resolve(snapshot));
  await page.at("settings-plugin-configuration-example-general", 0);
  expect((page.target("settings-plugin-configuration-example") as HTMLDetailsElement).open).toBe(
    true,
  );
  const input = within(page.scroller).getByRole("textbox", { name: "Display name" });
  fireEvent.change(input, { target: { value: "retained draft" } });
  page.target("settings-plugin-configuration-example-extra");
  page.click("Extra options");
  await page.at("settings-plugin-configuration-example-extra");
  page.target("settings-plugin-configuration-example-general");
  page.click("General options");
  await page.at("settings-plugin-configuration-example-general");
  expect(input).toHaveProperty("value", "retained draft");
  page.scroller.scrollTop = 41;
  page.click("General options");
  await page.at("settings-plugin-configuration-example-general");
  page.click("Example");
  await page.at("settings-plugin-configuration-example");
  page.scroller.scrollTop = 65;
  page.click("Example");
  await page.at("settings-plugin-configuration-example");
  expect(page.configuration.client.get).toHaveBeenCalledTimes(1);
  expect(page.configuration.client.update).not.toHaveBeenCalled();
  expect(within(page.scroller).getByText("Unsaved changes")).toBeTruthy();
});

it("retains localized deferred destinations and drafts across navigation depth changes", async () => {
  const page = mount();
  page.data.plugins[0]!.localization = {
    version: 1,
    locales: {
      "zh-CN": {
        configuration: {
          groups: { general: { title: "通用选项" } },
          fields: { name: { title: "显示名称" } },
        },
      },
    },
  };
  const read = deferred<typeof snapshot>();
  vi.mocked(page.configuration.client.get).mockReturnValueOnce(read.promise);
  page.click("Example");
  page.click("General options");
  await act(async () => read.resolve(snapshot));
  await page.at("settings-plugin-configuration-example-general", 0);
  const input = within(page.scroller).getByRole("textbox", { name: "Display name" });
  fireEvent.change(input, { target: { value: "retained localized draft" } });
  for (const [depth, ancestor] of [
    ["2", "Example"],
    ["1", "Plugins"],
  ] as const) {
    page.data.settings = { ...page.data.settings, settingsNavigationDepth: depth };
    page.rerender(<SettingsPageView services={page.services} />);
    const navigation = within(page.container.querySelector<HTMLElement>(".settings__nav")!);
    expect(navigation.queryByRole("button", { name: "General options" })).toBeNull();
    expect(navigation.getByRole("button", { name: ancestor }).hasAttribute("aria-current")).toBe(
      true,
    );
    expect(input).toHaveProperty("value", "retained localized draft");
  }
  page.data.settings = { ...page.data.settings, settingsNavigationDepth: "3" };
  page.rerender(<SettingsPageView services={page.services} />);
  await act(async () => i18n.changeLanguage("zh-CN"));
  const group = within(page.container.querySelector<HTMLElement>(".settings__nav")!).getByRole(
    "button",
    { name: "通用选项" },
  );
  expect(group.ariaCurrent).toBe("location");
  expect(group.dataset.navigationLevel).toBe("3");
  expect(within(page.scroller).getByRole("textbox", { name: "显示名称" })).toBe(input);
  page.target("settings-plugin-configuration-example-general");
  page.scroller.scrollTop = 41;
  fireEvent.click(group);
  await page.at("settings-plugin-configuration-example-general");
  expect(input).toHaveProperty("value", "retained localized draft");
  expect(page.captured.get("settings:pluginSelection")).toEqual({
    pluginId: "example",
    groupId: "general",
  });
  expect(page.configuration.client.get).toHaveBeenCalledTimes(1);
  expect(page.configuration.client.update).not.toHaveBeenCalled();
});

it("uses the owning document and transformed local scroll units inside an iframe", async () => {
  const iframe = document.createElement("iframe");
  iframe.style.transform = "scale(0.6)";
  document.body.append(iframe);
  const doc = iframe.contentDocument!;
  const page = mount(doc, 0.75);
  // A duplicate ID in the main document must never capture child-window navigation.
  const duplicate = document.createElement("div");
  duplicate.id = "settings-plugin-security-approved";
  document.body.append(duplicate);
  const approved = page.target(duplicate.id) as HTMLDetailsElement;
  page.click("Approved plugins");
  await page.at(approved.id);
  expect(approved.open).toBe(true);
  page.target("settings-plugin-provider-terminal");
  page.click(i18n.t("providers.terminal"));
  await page.at("settings-plugin-provider-terminal");
  page.scroller.scrollTop = 27;
  page.click(i18n.t("providers.terminal"));
  await page.at("settings-plugin-provider-terminal");
  page.click("Example");
  page.click("Extra options");
  await page.at("settings-plugin-configuration-example-extra", 0);
  expect(within(page.scroller).getByRole("region", { name: "Extra options" })).toBeTruthy();
  page.unmount();
  iframe.remove();
  duplicate.remove();
});

it("cancels a deferred destination when another request or category supersedes it", async () => {
  const page = mount();
  const read = deferred<typeof snapshot>();
  vi.mocked(page.configuration.client.get).mockReturnValueOnce(read.promise);
  page.click("Example");
  page.click("Extra options");
  page.click("Community");
  page.target("settings-plugin-source-community");
  page.click("Community");
  await page.at("settings-plugin-source-community");
  await act(async () => read.resolve(snapshot));
  expect(page.scroller.scrollTop).toBe(positions["settings-plugin-source-community"]! - 12);
  page.data.settingsRequest++;
  page.rerender(<SettingsPageView services={page.services} />);
  expect(page.scroller.scrollTop).toBe(0);
});

it("opens nested controlled and native details before measuring their destination", async () => {
  installGeometry(document);
  const states: boolean[] = [];
  function Scene() {
    const body = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const navigate = useSettingsNavigation(body, "scene", null, true);
    return (
      <>
        <button onClick={() => navigate("settings-plugin-source-community")}>Navigate</button>
        <div ref={body} className="settings__body">
          <details
            open={open}
            onToggle={(event) => {
              states.push(event.currentTarget.open);
              setOpen(event.currentTarget.open);
            }}
          >
            <summary>Controlled</summary>
            <details>
              <summary>Native</summary>
              <div id="settings-plugin-source-community" style={{ scrollMarginTop: 12 }}>
                Destination
              </div>
            </details>
          </details>
          <button onClick={() => setOpen((value) => !value)}>Rerender disclosure</button>
        </div>
      </>
    );
  }
  const page = render(<Scene />);
  const scroller = page.container.querySelector<HTMLElement>(".settings__body")!;
  fireEvent.click(page.getByRole("button", { name: "Navigate" }));
  await waitFor(() =>
    expect(scroller.scrollTop).toBe(positions["settings-plugin-source-community"]! - 12),
  );
  await waitFor(() => expect(states).toContain(true));
  for (const details of page.container.querySelectorAll("details")) expect(details.open).toBe(true);
  fireEvent.click(page.getByRole("button", { name: "Rerender disclosure" }));
  expect(page.container.querySelector("details")?.open).toBe(false);
  scroller.scrollTop = 17;
  fireEvent.click(page.getByRole("button", { name: "Navigate" }));
  await waitFor(() =>
    expect(scroller.scrollTop).toBe(positions["settings-plugin-source-community"]! - 12),
  );
  expect(page.container.querySelector("details")?.open).toBe(true);
});

it("finds installed Quick Commands without settings in the main and plugin searches", () => {
  const owner = fixture();
  owner.data.plugins = [{ id: "quick-commands", name: "Quick Commands", enabled: false }];
  owner.configuration.observe = vi.fn(async () => {});
  render(<SettingsPageView services={owner.services} />);
  const settings = screen.getByRole("textbox", { name: "Search settings" });
  const noSettings = i18n.t("configuration.noSettings");
  const matchingSettingsCount = () =>
    Number(screen.getByText(/^\d+ matching settings$/).textContent?.split(" ")[0]);
  fireEvent.change(settings, { target: { value: "quick -@plugin:quick" } });
  const otherQuickMatches = matchingSettingsCount();
  expect(screen.queryByRole("region", { name: "Plugin configuration" })).toBeNull();

  for (const query of [
    "quick",
    "QUICK COMMANDS",
    "QUICK-COMMANDS",
    "@plugin:Quick",
    "@PLUGIN:COMMANDS",
    '@plugin:"quick comm"',
    "@section:plugins @plugin:quick",
    "@plugin:missing,quick -@is:modified",
    "@plugin:quick -@group:general -@id:name",
  ]) {
    fireEvent.change(settings, { target: { value: query } });
    const results = screen.getByRole("region", { name: "Plugin configuration" });
    const summary = within(results).getByText("Quick Commands").closest("summary")!;
    expect(summary.closest("details")).toHaveProperty("open", true);
    expect(within(results).getByText("quick-commands")).toBeTruthy();
    expect(within(results).getByText(noSettings)).toBeTruthy();
    expect(matchingSettingsCount()).toBe(query === "quick" ? otherQuickMatches + 1 : 1);
    if (query === "quick")
      expect(document.querySelector(".settings-results")?.nextElementSibling).toBe(results);
    expect(screen.queryByText("No matches")).toBeNull();
  }

  const results = screen.getByRole("region", { name: "Plugin configuration" });
  const summary = within(results).getByText("Quick Commands").closest("summary")!;
  fireEvent.click(summary);
  expect(summary.closest("details")).toHaveProperty("open", false);
  fireEvent.click(summary);
  expect(summary.closest("details")).toHaveProperty("open", true);

  fireEvent.click(screen.getByRole("checkbox", { name: /modified/i }));
  expect(screen.getByText("0 matching settings")).toBeTruthy();
  expect(screen.getByText("No matches", { selector: ".settings-empty p" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Plugin configuration" })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: /modified/i }));

  for (const query of [
    "@plugin:quick @group:general",
    "@plugin:quick @id:quick-commands",
    "@plugin:quick @section:appearance",
    "@plugin:quick @is:modified",
    "@plugin:quick -@plugin:commands",
    "@plugin:missing",
  ]) {
    fireEvent.change(settings, { target: { value: query } });
    expect(screen.getByText("0 matching settings")).toBeTruthy();
    expect(screen.getByText("No matches", { selector: ".settings-empty p" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Plugin configuration" })).toBeNull();
  }

  fireEvent.change(settings, { target: { value: "" } });
  const local = screen.getByRole("textbox", { name: "Search plugin settings" });
  fireEvent.change(local, { target: { value: "@plugin:Quick" } });
  const localResults = screen.getByRole("region", { name: "Plugin configuration" });
  expect(within(localResults).getByText(noSettings)).toBeTruthy();
  expect(within(localResults).queryByText("No matches")).toBeNull();
  fireEvent.change(local, { target: { value: "@plugin:quick @id:name" } });
  expect(within(localResults).getByText("No matches")).toBeTruthy();
  expect(owner.configuration.observe).not.toHaveBeenCalled();
  expect(owner.configuration.client.get).not.toHaveBeenCalled();
});

it("keeps a plugin draft when a name match moves its section above other results", async () => {
  const owner = fixture();
  render(<SettingsPageView services={owner.services} />);
  const settings = screen.getByRole("textbox", { name: "Search settings" });
  fireEvent.change(settings, { target: { value: "@plugin:example" } });
  const field = await screen.findByRole("textbox", { name: "Display name" });
  fireEvent.change(field, { target: { value: "pending edit" } });
  for (const query of ["example", "@plugin:example"]) {
    fireEvent.change(settings, { target: { value: query } });
    expect(screen.getByRole("textbox", { name: "Display name" })).toBe(field);
    expect((field as HTMLInputElement).value).toBe("pending edit");
  }
  expect(owner.configuration.client.update).not.toHaveBeenCalled();
});

it("counts matching declared fields without adding another result for their plugin", async () => {
  const owner = fixture();
  render(<SettingsPageView services={owner.services} />);
  const settings = screen.getByRole("textbox", { name: "Search settings" });
  fireEvent.change(settings, { target: { value: "@plugin:EXAM" } });
  expect(screen.getByText("2 matching settings")).toBeTruthy();
  expect(await screen.findByRole("textbox", { name: "Display name" })).toBeTruthy();

  fireEvent.change(settings, { target: { value: "@plugin:example @group:general @id:name" } });
  expect(screen.getByText("1 matching settings")).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Display name" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Extra options" })).toBeNull();

  fireEvent.change(settings, { target: { value: "@plugin:example @is:modified" } });
  expect(screen.getByText("0 matching settings")).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull();
});
