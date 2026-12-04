import "./support";
import "@/i18n/i18n";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ForwardingSection } from "@/features/forwarding/ForwardingSection";
import type { ProxyGroup, ProxyRuntime } from "@/features/forwarding/model/proxy";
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
  fireEvent.click(group.getByRole("button", { name: "Start proxy group" }));
  await group.findByText("Running");
  expect(group.getByText("127.0.0.1:7890")).toBeTruthy();
  expect(group.getByText("127.0.0.1:8123")).toBeTruthy();
  expect(group.queryByText("127.0.0.1:7898")).toBeNull();
});
