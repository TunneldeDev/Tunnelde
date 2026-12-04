import "./support";
import "@/i18n/i18n";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ForwardingSection } from "@/features/forwarding/ForwardingSection";
import type { ProxyGroup, ProxyRoute, ProxyRuntime } from "@/features/forwarding/model/proxy";
import { host, invokeMock } from "./support";

it("saves independent proxy port switches and displays enabled runtime endpoints", async () => {
  let saved: ProxyGroup | undefined;
  let runtime: ProxyRuntime | undefined;
  const fallback = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation(async (command, args) => {
    if (command === "proxy_groups_list") return saved ? [saved] : [];
    if (command === "proxy_group_save") {
      saved = { ...args.group, id: "pg", revision: "r1" };
      return saved;
    }
    if (command === "proxy_runtime_list") return runtime ? [runtime] : [];
    if (command === "proxy_runtime_start") {
      runtime = {
        groupId: "pg",
        hostId: host.id,
        sessionId: "ssh",
        revision: "r1",
        startedAt: 1,
        activeConnections: 0,
        exposureWarning: false,
        mixedEndpoint: "127.0.0.1:7890",
        httpEndpoint: "127.0.0.1:8123",
        socksEndpoint: null,
      };
      return runtime;
    }
    return fallback(command, args);
  });
  render(<ForwardingSection host={host} />);
  fireEvent.click(await screen.findByRole("button", { name: "New proxy group" }));
  const ports = within(screen.getByRole("group", { name: "Port settings" }));
  const mixed = ports.getByRole("switch", { name: "Enable Mixed proxy port" });
  const socks = ports.getByRole("switch", { name: "Enable SOCKS5 proxy port" });
  const http = ports.getByRole("switch", { name: "Enable HTTP proxy port" });
  expect(mixed.getAttribute("aria-checked")).toBe("true");
  expect(socks.getAttribute("aria-checked")).toBe("false");
  const httpPort = ports.getByRole<HTMLInputElement>("spinbutton", { name: "HTTP proxy port" });
  expect(httpPort.value).toBe("7899");
  expect(httpPort.disabled).toBe(true);
  fireEvent.click(http);
  fireEvent.change(httpPort, { target: { value: "8123" } });
  const section = screen.getByRole("heading", { name: "Proxy forwarding" }).closest("section")!;
  fireEvent.click(within(section).getByRole("button", { name: "Save" }));
  const group = within(await screen.findByRole("region", { name: "Proxy" }));
  expect(saved).toMatchObject({
    mixedPort: 7890,
    mixedEnabled: true,
    listenPort: 7898,
    socksEnabled: false,
    httpPort: 8123,
    httpEnabled: true,
  });
  fireEvent.click(group.getByRole("button", { name: "Add route" }));
  expect(screen.getByRole("heading", { name: "Add route" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(group.getByRole("button", { name: "Start proxy group" }));
  await group.findByText("Running");
  expect(group.getByText("127.0.0.1:7890")).toBeTruthy();
  expect(group.getByText("127.0.0.1:8123")).toBeTruthy();
  expect(group.queryByText("127.0.0.1:7898")).toBeNull();
});

it("edits a legacy proxy route into a port list and preserves requested ports", async () => {
  const group: ProxyGroup = {
    id: "pg",
    hostId: host.id,
    name: "Proxy",
    listenHost: "127.0.0.1",
    listenPort: 7898,
    socksEnabled: false,
    httpPort: 7899,
    httpEnabled: false,
    mixedPort: 7890,
    mixedEnabled: true,
    authMode: "none",
    authUsername: "",
    missPolicy: "direct",
    autoStart: false,
    autoRetry: false,
    revision: "g1",
  };
  let route: ProxyRoute = {
    id: "github",
    groupId: group.id,
    name: "GitHub",
    mode: "group",
    matchHost: "github.com",
    matchPort: 80,
    targetHost: "github.com",
    targetPort: 80,
    revision: "r1",
  };
  const fallback = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation(async (command, args) => {
    if (command === "proxy_groups_list") return [group];
    if (command === "proxy_routes_list") return [route];
    if (command === "proxy_route_save") {
      route = { ...args.route, revision: "r2" };
      return route;
    }
    return fallback(command, args);
  });
  render(<ForwardingSection host={host} />);
  fireEvent.click(await screen.findByRole("button", { name: "Actions for “GitHub”" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
  expect(screen.getByRole("heading", { name: "Edit route" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Add route" })).toBeNull();
  const ports = screen.getByRole<HTMLInputElement>("textbox", { name: "Match ports" });
  const targetPort = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Remote port" });
  expect(ports.value).toBe("80");
  expect(targetPort.value).toBe("80");
  fireEvent.change(ports, { target: { value: "80, 9000-8000" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert").textContent).toContain("Enter up to 64 ports or ranges");
  expect(invokeMock).not.toHaveBeenCalledWith("proxy_route_save", expect.anything());

  fireEvent.change(ports, { target: { value: "80，443, 8000-8010" } });
  fireEvent.change(targetPort, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("github.com:[80, 443, 8000-8010] → github.com (Keep requested port)");
  expect(invokeMock).toHaveBeenCalledWith("proxy_route_save", {
    expectedRevision: "r1",
    route: expect.objectContaining({
      matchPort: undefined,
      matchPorts: [80, 443, { start: 8000, end: 8010 }],
      targetPort: null,
    }),
  });
  fireEvent.click(screen.getByRole("button", { name: "Actions for “GitHub”" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Match ports" }).value).toBe(
    "80, 443, 8000-8010",
  );
  expect(screen.getByRole<HTMLInputElement>("spinbutton", { name: "Remote port" }).value).toBe("");
});
