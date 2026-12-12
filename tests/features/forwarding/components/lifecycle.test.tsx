import "./support";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@/i18n/i18n";
import { ForwardingSection } from "@/features/forwarding/ForwardingSection";

import type { ProxyGroup, ProxyRoute } from "@/features/forwarding/model/proxy";
import { useSsh } from "@/store/session/ssh";
import type { Host } from "@/lib/api/types";
import { translateError } from "@/lib/api/errors";
import { useDialogs } from "@/store/ui/dialogs";
import { domainEvents } from "@/lib/events/domain";
import {
  connect,
  forwardingRuleWithoutAutomation,
  host,
  invokeMock,
  rowsState,
  savedRule,
} from "./support";

describe("ForwardingSection groups and lifecycle", () => {
  it("shows a delayed deletion conflict even when the rule no longer exists", async () => {
    rowsState.value = [savedRule()];
    render(<ForwardingSection host={host} />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Database" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const confirmation = vi.mocked(useDialogs.getState().confirm).mock.calls.at(-1)![0];
    rowsState.value = [];
    act(() => domainEvents.forwardsChanged());
    await screen.findByText("No forwarding rules yet");
    await act(async () => {
      await confirmation.onConfirm();
    });
    expect((await screen.findByRole("alert")).textContent).toContain("changed or was deleted");
    expect(rowsState.value).toHaveLength(0);
  });
  it("does not resurrect a rule deleted while its editor was open", async () => {
    rowsState.value = [savedRule()];
    render(<ForwardingSection host={host} />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Database" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Keep deleted draft" } });
    rowsState.value = [];
    act(() => domainEvents.forwardsChanged());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("changed or was deleted");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Keep deleted draft");
    expect(rowsState.value).toHaveLength(0);
  });
  it("does not start a changed endpoint after the user finishes connecting", async () => {
    rowsState.value = [savedRule()];
    render(<ForwardingSection host={host} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await screen.findByRole("button", { name: "Connect forwarding" });
    rowsState.value = [{ ...savedRule(), targetPort: 9999, revision: "new-version" }];
    fireEvent.click(await screen.findByRole("button", { name: "Connect forwarding" }));
    expect((await screen.findByRole("alert")).textContent).toContain("changed or was deleted");
    expect(rowsState.value[0]?.active).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith(
      "forwarding_start_managed",
      expect.objectContaining({
        id: "rule",
        expectedRevision: "original-version",
      }),
    );
  });
  it("saves independent automation preferences outside the stable rule payload and preserves them on edit", async () => {
    rowsState.value = [{ ...savedRule(), automation: { autoStart: true, autoRetry: false } }];
    render(<ForwardingSection host={host} />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Database" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(
      screen.getByRole("switch", { name: "Start when the app opens" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen.getByRole("switch", { name: "Retry automatically" }).getAttribute("aria-checked"),
    ).toBe("false");
    fireEvent.click(screen.getByRole("switch", { name: "Retry automatically" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("forwarding_save", {
        groupId: null,
        assignGroup: true,
        rule: forwardingRuleWithoutAutomation(),
        expectedRevision: "original-version",
        automation: { autoStart: true, autoRetry: true },
      }),
    );
  });
  it("allows stopping automatic retries even when no SSH connection is active", async () => {
    rowsState.value = [
      {
        ...savedRule(),
        automation: { autoStart: false, autoRetry: true },
        automationStatus: {
          phase: "retrying",
          retryAt: Date.now() + 2000,
          error: { code: "ssh", message: "ssh.timeout" },
        },
      },
    ];
    render(<ForwardingSection host={host} />);
    expect(await screen.findByText("Waiting to retry")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Start all" }).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("forwarding_stop", {
        id: "rule",
        expectedRevision: rowsState.value[0]!.revision,
        runtimeId: rowsState.value[0]!.runtimeId ?? null,
      }),
    );
    expect(screen.queryByRole("button", { name: "Connect forwarding" })).toBeNull();
  });
  it("shows startup only on the current rule and leaves automatic retries alone in a group batch", async () => {
    connect();
    rowsState.value = ["one", "two", "retry", "other"].map((id) => ({
      ...savedRule(),
      id,
      name: id,
      groupId: id === "other" ? null : "services",
      ...(id === "retry"
        ? {
            automationStatus: {
              phase: "retrying" as const,
              retryAt: Date.now() + 2000,
              error: null,
            },
          }
        : {}),
    }));
    const implementation = invokeMock.getMockImplementation()!;
    let release!: () => void;
    invokeMock.mockImplementation(async (command, args) => {
      if (command === "forwarding_groups_list")
        return [{ id: "services", name: "Services", hostId: "host", revision: "g1" }];
      if (command === "forwarding_start_managed" && args.id === "one")
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return implementation(command, args);
    });
    render(<ForwardingSection host={host} />);
    const region = await screen.findByRole("region", { name: "Services" });
    fireEvent.click(within(region).getByRole("button", { name: /start.*services/i }));
    await within(region).findByText("Starting…");
    expect(within(region).getByText("Waiting to retry")).toBeTruthy();
    expect(within(region).getByText("Stopped")).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Ungrouped" })).getByText("Stopped"),
    ).toBeTruthy();
    await act(async () => release());
    await waitFor(() => expect(within(region).getAllByText("Running")).toHaveLength(2));
    expect(
      invokeMock.mock.calls
        .filter(([cmd]) => cmd === "forwarding_start_managed")
        .map(([, args]) => args.id),
    ).toEqual(["one", "two"]);
  });
  it("disconnects only the confirmed forwarding connections, preserving newer and terminal sessions", async () => {
    const connection = {
      hostId: "host",
      title: "server",
      address: "qa@server:22",
      cols: 80,
      rows: 24,
      connectedAt: 1,
    };
    useSsh.setState({
      sessions: [
        { ...connection, id: "one", purpose: "forwarding" },
        { ...connection, id: "two", purpose: "forwarding" },
        { ...connection, id: "terminal", terminal: true },
      ],
    });
    render(<ForwardingSection host={host} />);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const confirmMock = useDialogs.getState().confirm as ReturnType<typeof vi.fn>;
    expect(confirmMock.mock.calls[0]![0].body).toContain("2 forwarding connections on server");
    act(() =>
      useSsh.setState((state) => ({
        sessions: [...state.sessions, { ...connection, id: "later", purpose: "forwarding" }],
      })),
    );
    await act(async () => confirmMock.mock.calls[0]![0].onConfirm());
    expect(useSsh.getState().sessions.map((session) => session.id)).toEqual(["terminal", "later"]);
  });
  it("saves a rule into the selected group and shows it under that group", async () => {
    const implementation = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command, args) => {
      if (command === "forwarding_groups_list")
        return [{ id: "shared", hostId: "host", name: "Services", revision: "group-v1" }];
      return implementation(command, args);
    });
    render(<ForwardingSection host={host} />);
    await screen.findByRole("region", { name: "Services" });
    fireEvent.click(screen.getByRole("button", { name: "Add forward" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Database" } });
    fireEvent.click(screen.getByRole("button", { name: "Forwarding group" }));
    fireEvent.click(screen.getByRole("option", { name: "Services" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "forwarding_save",
        expect.objectContaining({ groupId: "shared", assignGroup: true }),
      ),
    );
    const group = await screen.findByRole("region", { name: "Services" });
    expect(within(group).getByRole("heading", { name: "Services", level: 3 }).className).toBe(
      "forward-group__title",
    );
    const rule = within(group).getByText("Database");
    expect(rule.closest(".forward-rules")?.parentElement).toBe(group);
    expect(rule.closest("h3")).toBeNull();
    expect(screen.queryByRole("region", { name: "Ungrouped" })).toBeNull();
  });
  it("keeps Add forwarding and New group adjacent and preserves group creation/revision rename", async () => {
    let groups: { id: string; hostId: string; name: string; revision: string }[] = [];
    invokeMock.mockImplementation(async (command, args) => {
      if (command === "forwarding_list") return [];
      if (command === "forwarding_groups_list") return groups;
      if (command === "forwarding_group_save") {
        groups = [
          { id: args.id ?? "created", hostId: args.hostId, name: args.name, revision: "g2" },
        ];
        return groups[0];
      }
    });
    render(<ForwardingSection host={host} />);
    const add = await screen.findByRole("button", { name: "Add forward" });
    const create = screen.getByRole("button", { name: "New forwarding group" });
    expect(create.parentElement).toBe(add.parentElement);
    expect(add.nextElementSibling).toBe(create);
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    fireEvent.click(create);
    fireEvent.change(screen.getByRole("textbox", { name: "Group name" }), {
      target: { value: "Services" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("region", { name: "Services" });
    expect(invokeMock).toHaveBeenCalledWith("forwarding_group_save", {
      hostId: "host",
      name: "Services",
    });
    fireEvent.click(
      within(screen.getByRole("region", { name: "Services" })).getByRole("button", {
        name: "More",
      }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Group name" }), {
      target: { value: "Databases" },
    });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Group name" }), { key: "Enter" });
    await screen.findByRole("region", { name: "Databases" });
    expect(invokeMock).toHaveBeenCalledWith("forwarding_group_save", {
      hostId: "host",
      id: "created",
      name: "Databases",
      expectedRevision: "g2",
    });
  });
  it("shows only the host name and uses the same centered empty state in both forwarding sections", async () => {
    const displayHost = {
      id: "host",
      name: "Production",
      username: "alice",
      host: "example.com",
      port: 2222,
    } as Host;
    render(<ForwardingSection host={displayHost} />);
    const portSection = (await screen.findByRole("heading", { name: "Port forwarding" })).closest(
      "section",
    )!;
    const socksSection = (await screen.findByRole("heading", { name: "Proxy forwarding" })).closest(
      "section",
    )!;
    expect(within(portSection).getByText("Production")).toBeTruthy();
    expect(within(socksSection).getByText("Production")).toBeTruthy();
    expect(screen.queryByText("alice@example.com:2222")).toBeNull();

    const portEmpty = within(portSection).getByText("No forwarding rules yet");
    const socksEmpty = within(socksSection).getByText("No proxy group yet");
    expect(portEmpty.className).toBe("forwarding__empty");
    expect(socksEmpty.className).toBe("forwarding__empty");
    expect(socksEmpty.textContent).not.toContain(".");
  });
  it("confirms before deleting an empty forwarding group and captures its revision", async () => {
    let groups = [{ id: "empty-group", hostId: "host", name: "Empty group", revision: "g1" }];
    const implementation = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command, args) => {
      if (command === "forwarding_groups_list") return groups;
      if (command === "forwarding_group_remove") {
        groups = groups.filter((group) => group.id !== args.id);
        return;
      }
      return implementation(command, args);
    });
    render(<ForwardingSection host={host} />);
    const region = await screen.findByRole("region", { name: "Empty group" });
    fireEvent.click(within(region).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    expect(invokeMock).not.toHaveBeenCalledWith("forwarding_group_remove", expect.anything());
    const confirmation = vi.mocked(useDialogs.getState().confirm).mock.calls.at(-1)![0];
    expect(confirmation.title).toBe("Delete forwarding group?");
    expect(confirmation.body).toContain("Empty group");
    await act(async () => confirmation.onConfirm());
    expect(invokeMock).toHaveBeenCalledWith("forwarding_group_remove", {
      id: "empty-group",
      expectedRevision: "g1",
    });
  });
  it("confirms before deleting SOCKS5 groups and routes", async () => {
    const emptyGroup: ProxyGroup = {
      id: "empty-proxy",
      hostId: "host",
      name: "Empty proxy",
      listenHost: "127.0.0.1",
      listenPort: 1080,
      socksEnabled: true,
      httpPort: 7899,
      httpEnabled: false,
      mixedPort: 7890,
      mixedEnabled: false,
      authMode: "none",
      authUsername: "",
      missPolicy: "direct",
      autoStart: false,
      autoRetry: false,
      revision: "pg1",
    };
    const routeGroup: ProxyGroup = {
      ...emptyGroup,
      id: "route-proxy",
      name: "Route proxy",
      listenPort: 1081,
      revision: "pg2",
    };
    const route: ProxyRoute = {
      id: "route",
      groupId: routeGroup.id,
      name: "Example route",
      mode: "group",
      matchHost: "api.example.com",
      matchPort: 443,
      targetHost: "internal.example.com",
      targetPort: 8443,
      bindHost: null,
      bindPort: null,
      revision: "pr1",
    };
    let groups = [emptyGroup, routeGroup];
    let routes = [route];
    const implementation = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (command, args) => {
      if (command === "proxy_groups_list") return groups;
      if (command === "proxy_routes_list")
        return routes.filter((item) => item.groupId === args.groupId);
      if (command === "proxy_group_remove") {
        groups = groups.filter((group) => group.id !== args.id);
        return;
      }
      if (command === "proxy_route_remove") {
        routes = routes.filter((item) => item.id !== args.id);
        return;
      }
      return implementation(command, args);
    });
    render(<ForwardingSection host={host} />);

    const emptyRegion = await screen.findByRole("region", { name: "Empty proxy" });
    fireEvent.click(within(emptyRegion).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(invokeMock).not.toHaveBeenCalledWith("proxy_group_remove", expect.anything());
    const groupConfirmation = vi.mocked(useDialogs.getState().confirm).mock.calls.at(-1)![0];
    expect(groupConfirmation.title).toBe("Delete proxy group?");
    expect(groupConfirmation.body).toContain("Empty proxy");
    await act(async () => groupConfirmation.onConfirm());
    expect(invokeMock).toHaveBeenCalledWith("proxy_group_remove", {
      id: emptyGroup.id,
      expectedRevision: emptyGroup.revision,
    });

    const routeRegion = await screen.findByRole("region", { name: "Route proxy" });
    fireEvent.click(
      within(routeRegion).getByRole("button", { name: "Actions for “Example route”" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(invokeMock).not.toHaveBeenCalledWith("proxy_route_remove", expect.anything());
    const routeConfirmation = vi.mocked(useDialogs.getState().confirm).mock.calls.at(-1)![0];
    expect(routeConfirmation.title).toBe("Delete proxy route?");
    expect(routeConfirmation.body).toContain("Example route");
    await act(async () => routeConfirmation.onConfirm());
    expect(invokeMock).toHaveBeenCalledWith("proxy_route_remove", {
      id: route.id,
      expectedRevision: route.revision,
    });
  });
  it("shares one group snapshot across host surfaces and keeps empty groups host-scoped", async () => {
    const implementation = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation((command, args) =>
      command === "forwarding_groups_list"
        ? Promise.resolve([
            { id: "one-group", hostId: "host", name: "First empty group", revision: "one" },
            { id: "two-group", hostId: "other", name: "Second empty group", revision: "two" },
          ])
        : implementation(command, args),
    );
    const view = render(
      <>
        <ForwardingSection host={host} />
        <ForwardingSection host={{ ...host, id: "other", name: "Other" }} />
      </>,
    );
    const first = await screen.findByRole("region", { name: "First empty group" });
    const second = await screen.findByRole("region", { name: "Second empty group" });
    expect(first.closest(".forwarding")).not.toBe(second.closest(".forwarding"));
    expect(
      within(first.closest(".forwarding") as HTMLElement).queryByRole("region", {
        name: "Second empty group",
      }),
    ).toBeNull();
    expect(
      invokeMock.mock.calls.filter(([command]) => command === "forwarding_groups_list"),
    ).toHaveLength(1);
    view.unmount();
    render(<ForwardingSection host={host} />);
    await screen.findByRole("region", { name: "First empty group" });
    expect(
      invokeMock.mock.calls.filter(([command]) => command === "forwarding_groups_list"),
    ).toHaveLength(2);
  });
  it("invalidates provider frames immediately when a local rule, group or session source changes before React commits", async () => {
    const { useForwardingController } =
      await import("@/features/forwarding/runtime/useForwardingController");
    const { forwardingStore } = await import("@/features/forwarding/data/store");
    const { forwardingGroupsStore } = await import("@/features/forwarding/data/groups");
    const hook = renderHook(() => useForwardingController(host));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.validate()).toBe(true);
    const ruleFrame = hook.result.current;
    await act(async () => {
      forwardingStore.accept((entries) => [...entries]);
      expect(ruleFrame.validate()).toBe(false);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    await waitFor(() => expect(hook.result.current.validate()).toBe(true));
    const groupFrame = hook.result.current;
    await act(async () => {
      forwardingGroupsStore.accept((entries) => [...entries]);
      expect(groupFrame.validate()).toBe(false);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    await waitFor(() => expect(hook.result.current.validate()).toBe(true));
    const sessionFrame = hook.result.current;
    await act(async () => {
      useSsh.setState({ sessions: [] });
      expect(sessionFrame.validate()).toBe(false);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
  });
  it("reports a stale stop without hiding or stopping the replacement listener", async () => {
    connect();
    rowsState.value = [
      { ...savedRule(), active: true, sessionId: "current", runtimeId: "old-runtime" },
    ];
    const original = rowsState.value[0]!;
    const implementation = invokeMock.getMockImplementation()!;
    let release!: () => void;
    invokeMock.mockImplementation(async (command, args) => {
      if (command === "forwarding_stop") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        if (
          rowsState.value[0]?.runtimeId !== args.runtimeId ||
          rowsState.value[0]?.revision !== args.expectedRevision
        )
          throw { code: "validation", message: "forward.changed" };
        throw new Error("a stale stop must never pass CAS");
      }
      return implementation(command, args);
    });
    render(<ForwardingSection host={host} />);
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await screen.findByRole("button", { name: "Stopping…" });
    await act(async () => {
      rowsState.value = [{ ...original, runtimeId: "new-runtime" }];
      release();
    });
    expect((await screen.findByRole("alert")).textContent).toContain(
      translateError({ code: "validation", message: "forward.changed" }),
    );
    expect(invokeMock).toHaveBeenCalledWith("forwarding_stop", {
      id: original.id,
      expectedRevision: original.revision,
      runtimeId: "old-runtime",
    });
    expect(rowsState.value[0]?.runtimeId).toBe("new-runtime");
    expect(rowsState.value[0]?.active).toBe(true);
    expect(await screen.findByText("Running")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Stop" }).disabled).toBe(false);
  });
});
