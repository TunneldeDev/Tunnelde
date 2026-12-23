import "@/i18n/i18n";
import { readStylesheet } from "../../support/readStylesheet";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HostPageView, type HostPageServices } from "@/features/hosts/HostPage";
import type { Host } from "@/lib/api/types";
const host: Host = {
  id: "a",
  name: "Production",
  host: "server.invalid",
  port: 2222,
  username: "dev",
  authMethod: "key",
  keyPath: "/display/key",
  groupId: "g",
  favorite: false,
  color: null,
  tags: ["web"],
  note: "Metadata",
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 1,
  updatedAt: 1,
};
const services = (): HostPageServices => ({
  connect: vi.fn(),
  sftp: vi.fn(),
  monitor: vi.fn(),
  processes: vi.fn(),
  favorite: vi.fn(),
  edit: vi.fn(),
  editRoute: vi.fn(),
  editRdpSettings: vi.fn(),
  remove: vi.fn(),
  duplicate: vi.fn(),
});
afterEach(cleanup);
it("renders the complete production metadata and injected sections, routing all effects explicitly", () => {
  const effects = services();
  render(
    <HostPageView host={host} groupName="Servers" services={effects}>
      <section>Forwarding and plugin sections</section>
    </HostPageView>,
  );
  expect(screen.getByRole("heading", { name: "Production" })).toBeTruthy();
  for (const text of [
    "Servers",
    "/display/key",
    "web",
    "Metadata",
    "Forwarding and plugin sections",
  ])
    expect(screen.getByText(text)).toBeTruthy();
  const labels = [
    [/^Connect$/, "connect"],
    [/^Files$/, "sftp"],
    [/^Open monitor$/, "monitor"],
    [/^Processes$/, "processes"],
    [/^Add to favorites$/, "favorite"],
    [/^Edit$/, "edit"],
    [/^Delete$/, "remove"],
    [/^Duplicate$/, "duplicate"],
  ] as const;
  for (const [name, key] of labels) {
    if (["monitor", "processes", "remove", "duplicate"].includes(key)) {
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      fireEvent.click(screen.getByRole("menuitem", { name }));
    } else fireEvent.click(screen.getByRole("button", { name }));
    expect(effects[key]).toHaveBeenCalledOnce();
  }
});
it("lets the host identity and actions reflow without hiding buttons", () => {
  // JSDOM does not lay out boxes; check the cascade on the production markup.
  const style = document.createElement("style");
  style.textContent = readStylesheet("src/styles/app.css");
  document.head.append(style);
  try {
    const { container } = render(<HostPageView host={host} services={services()} />);
    const header = container.querySelector("header")!;
    expect(getComputedStyle(header).display).toBe("flex");
    expect(getComputedStyle(header).flexWrap).toBe("wrap");

    expect(header.children).toHaveLength(2);
    const identity = header.children[0]!;
    const actions = header.children[1]!;
    expect(identity.contains(screen.getByRole("heading", { name: host.name }))).toBe(true);
    const address = screen.getByText("SSH · dev@server.invalid:2222");
    expect(identity.contains(address)).toBe(true);
    expect(identity.querySelector(".host-head__dot")).not.toBeNull();
    expect(getComputedStyle(identity).minWidth).toBe("0");
    const textStyle = getComputedStyle(address.parentElement!);
    expect(textStyle.minWidth).toBe("0");
    expect(textStyle.overflowWrap).toBe("anywhere");
    expect(getComputedStyle(actions).display).toBe("flex");
    expect(getComputedStyle(actions).flexWrap).toBe("wrap");
    expect(getComputedStyle(actions).maxWidth).toBe("100%");
    const buttons = actions.querySelectorAll("button");
    expect(buttons).toHaveLength(4);
    for (const button of buttons) expect(getComputedStyle(button).flexShrink).toBe("0");
    const monitor = screen.getByRole("button", { name: "Edit" });
    // A single action also needs to fit when the scrollbar takes up part of the narrow pane.
    const monitorStyle = getComputedStyle(monitor);
    expect(monitorStyle.maxWidth).toBe("100%");
    expect(monitorStyle.whiteSpace).toBe("normal");
    expect(monitorStyle.overflowWrap).toBe("anywhere");
    expect(monitorStyle.height).toBe("auto");
    expect(getComputedStyle(monitor.querySelector(".td-btn__icon")!).flexShrink).toBe("0");
  } finally {
    style.remove();
  }
});
it("preserves discovery-host restrictions and offers an explicit saved copy", () => {
  const effects = services();
  render(
    <HostPageView
      host={{
        ...host,
        protocol: "rdp",
        source: { pluginId: "p", pluginName: "Discovery", id: "s", entryId: "a", label: "Fleet" },
      }}
      services={effects}
    />,
  );
  expect(screen.queryByRole("button", { name: /^Delete$/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Edit$/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Advanced RDP settings" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Save as my host$/ }));
  expect(effects.duplicate).toHaveBeenCalledOnce();
});
it("renders a deleted host as an empty page, never stale clickable metadata", () => {
  render(<HostPageView host={null} services={services()} />);
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});
