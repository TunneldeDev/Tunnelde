import { fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { fixture, ready, loads, sessionId, passwordIdentity } from "./draftHandoffFixture";
import { rdpApi } from "@/lib/api/rdp";
import { createWindowViews, useWindowViews } from "@/lib/panels/native/windowViews";
import type { PanelWindowClient } from "@/lib/panels/native/windowClient";
import type { NativePanelSnapshot, PanelLease } from "@/lib/panels/native/windowProtocol";
import { createRdpWindowServices } from "@/features/rdp/windowServices";

const dom = { version: 1 as const, scroll: {}, focus: null };
const lease: PanelLease = { panelId: `rdp:${sessionId}`, windowId: "main", generation: 1 };
const fixtures: ReturnType<typeof createWindowViews>[] = [];
afterEach(() => fixtures.splice(0).forEach((views) => views.dispose()));

async function ownedFixture() {
  const f = fixture();
  let checkpoint: unknown = null;
  const control = vi.fn(async (request: Parameters<PanelWindowClient["control"]>[0]) => {
    if (request.action === "view") return checkpoint;
    if (request.action === "checkpoint") checkpoint = request.state;
    return null;
  });
  const client = {
    windowId: "main",
    control,
    rdp: {
      session: () => rdpApi.session(sessionId),
      probe: (_lease: unknown, target: Parameters<typeof rdpApi.probe>[1]) =>
        rdpApi.probe(sessionId, target),
      profile: (_lease: unknown, request: Parameters<typeof rdpApi.profile>[0]) =>
        rdpApi.profile(request),
      connect: (_lease: unknown, request: Parameters<typeof rdpApi.connect>[0]) =>
        rdpApi.connect(request),
      disconnect: () => rdpApi.disconnect(sessionId),
      readPassword: vi.fn((_target, identity, receipt) => f.password.read(identity, receipt)),
      writePassword: vi.fn((_lease, value, identity) => f.password.write(value, identity)),
    } satisfies Partial<PanelWindowClient["rdp"]>,
  } as unknown as PanelWindowClient;
  const views = createWindowViews(client);
  fixtures.push(views);
  const snapshot = (panels: PanelLease[]): NativePanelSnapshot => ({
    windows: [],
    panels,
    transfers: [],
    rdpViews: [{ panelId: lease.panelId }],
  });
  const record = () => useWindowViews.getState().entries.get(lease.panelId)!;
  const binding = () => ({
    controller: record().controller,
    services: createRdpWindowServices(client, record),
  });
  await views.reconcile(snapshot([lease]));
  const source = await f.sourceDraft("checkpoint-secret", binding());
  views.registerRoot(lease.panelId, () => dom);
  await views.checkpoint(lease.panelId);
  async function remount() {
    source.unmount();
    await views.reconcile(snapshot([]));
    await views.reconcile(snapshot([lease]));
    const remounted = f.mount(undefined, true, binding());
    await ready(remounted.controller);
    expect(control).toHaveBeenLastCalledWith({ action: "view", lease });
    expect(record().staged).toBe(false);
    expect(client.rdp.readPassword).toHaveBeenLastCalledWith(
      { kind: "owned", lease },
      passwordIdentity,
      expect.any(String),
    );
    return remounted;
  }
  return { ...f, views, client, source, control, remount, record };
}

it.each(["connect", "lock", "failed publication"])(
  "recovers a usable draft from the actual owned checkpoint read after %s",
  async (reason) => {
    const f = await ownedFixture();
    if (reason === "failed publication") {
      f.control.mockRejectedValueOnce(new Error("checkpoint unavailable"));
      await expect(f.views.checkpoint(lease.panelId)).rejects.toThrow("checkpoint unavailable");
    } else f.clearPrivate(); // Native connect admission and security revocation both clear it.
    const owner = await f.remount();
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(screen.getByLabelText("Password")).toHaveProperty("disabled", false);
    expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "DRAFT");
    expect(screen.queryByRole("switch", { name: "Remember password" })).toBeNull();
    expect(owner.controller.capture().fields["rdp.remember"]).toBe(false);
    expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false);
    expect(loads()).toHaveLength(1);
    expect(rdpApi.connect).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "manual-reentry" } });
    const next = f.mount(await f.capture(owner), false);
    await ready(next.controller);
    next.activate();
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "manual-reentry");
    expect(loads()).toHaveLength(1);
  },
);

it("rejects a move entering an in-flight checkpoint, then recovers its unpublished old checkpoint", async () => {
  const f = await ownedFixture();
  const write = f.password.write.getMockImplementation()!;
  let release!: () => void;
  f.password.write.mockImplementationOnce(async (...args) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return write(...args);
  });
  const pending = f.views.checkpoint(lease.panelId);
  f.views.setMoving(lease.panelId, true);
  await expect(f.views.captureForMove(lease.panelId)).rejects.toThrow(
    "panel.window.moveInProgress",
  );
  const count = f.control.mock.calls.length;
  release();
  await pending;
  expect(f.control).toHaveBeenCalledTimes(count); // Flush succeeded, publication was fenced.
  const retry = await f.views.captureForMove(lease.panelId);
  const proof = retry.view.fields["rdp.password"] as string;
  const writes = f.password.write.mock.calls.length;
  await f.views.checkpoint(lease.panelId);
  expect(f.password.write).toHaveBeenCalledTimes(writes);
  expect(await f.password.read(passwordIdentity, proof)).toBe("checkpoint-secret");
  f.views.setMoving(lease.panelId, false);
  await f.remount();
  expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
  expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false);
  expect(loads()).toHaveLength(1);
});

it("retries a changed identity during move capture and prevents a checkpoint invalidating its new proof", async () => {
  const f = await ownedFixture();
  const write = f.password.write.getMockImplementation()!;
  let release!: () => void;
  f.password.write.mockImplementationOnce(async (...args) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return write(...args);
  });
  const moving = f.views.captureForMove(lease.panelId);
  fireEvent.change(screen.getByLabelText("User"), { target: { value: "edited" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "edited-secret" } });
  const writes = f.password.write.mock.calls.length;
  await f.views.checkpoint(lease.panelId);
  expect(f.password.write).toHaveBeenCalledTimes(writes);
  release();
  const state = await moving;
  expect(f.password.write).toHaveBeenLastCalledWith("edited-secret", {
    ...passwordIdentity,
    username: "edited",
  });
  const proof = state.view.fields["rdp.password"] as string;
  expect(await f.password.read(passwordIdentity, proof)).toBeNull();
  expect(await f.password.read({ ...passwordIdentity, username: "edited" }, proof)).toBe(
    "edited-secret",
  );
  f.source.unmount();
  const destination = f.mount(state.view, false);
  await ready(destination.controller);
  destination.activate();
  expect(screen.getByLabelText("Password")).toHaveProperty("value", "edited-secret");
  expect(screen.getByLabelText("User")).toHaveProperty("value", "edited");
  expect(loads()).toHaveLength(1);
});
