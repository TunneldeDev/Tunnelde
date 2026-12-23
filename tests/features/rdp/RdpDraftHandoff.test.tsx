import { useToasts } from "@/store/ui/toasts";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  fixture,
  ready,
  loads,
  saves,
  target,
  profile,
  passwordIdentity,
  securityListeners,
} from "./draftHandoffFixture";
import { rdpApi } from "@/lib/api/rdp";
import type { DesktopHostProfile } from "@/lib/api/desktopHosts";
import { viewStateSnapshot } from "@/lib/session/workspace/viewState";

describe("RDP login draft across native window handoff", () => {
  it("reconnects a moved desktop on demand without claiming a confirmed saved password before reading", async () => {
    const f = fixture();
    const source = f.mount();
    await screen.findByText("Desktop pixels");
    const destination = f.mount(await f.capture(source), false);
    await ready(destination.controller);
    destination.activate();
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    const password = await screen.findByLabelText("Password");
    expect(password).toHaveProperty("value", "");
    expect(password).toHaveProperty("placeholder", "");
    expect(loads()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(rdpApi.connect).toHaveBeenCalledTimes(2));
    expect(rdpApi.connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ password: "vault-secret", domain: "SAVED" }),
    );
    expect(loads()).toHaveLength(2);
    expect(saves()).toHaveLength(0);
  });

  it.each(["missing", "malformed", "identity mismatch"])(
    "rejects %s proof during staging but allows manual owned recovery",
    async (reason) => {
      const f = fixture();
      const capsule = await f.capture(await f.sourceDraft("unsent-secret"));
      if (reason === "missing") delete capsule.fields["rdp.password"];
      if (reason === "malformed") capsule.fields["rdp.password"] = "invalid";
      if (reason === "identity mismatch")
        capsule.fields["rdp.login"] = {
          host: passwordIdentity.host,
          port: passwordIdentity.port,
          username: passwordIdentity.username,
          domain: "OTHER",
        };
      const staged = f.mount(capsule, false);
      await waitFor(() => expect(useToasts.getState().items.length).toBeGreaterThan(0));
      await expect(staged.controller.waitReady(new AbortController().signal)).rejects.toBeDefined();
      staged.unmount();
      const owner = f.mount(capsule);
      await ready(owner.controller);
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
      expect(screen.getByLabelText("Password")).toHaveProperty("disabled", false);
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty(
        "value",
        reason === "identity mismatch" ? "OTHER" : "DRAFT",
      );
      expect(loads()).toHaveLength(1);
      expect(rdpApi.connect).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { label: "nonempty", value: "unsent-secret" },
    { label: "intentionally empty", value: "" },
  ])("preserves the exact hydrated draft with a $label password", async ({ value }) => {
    const f = fixture();
    const source = await f.sourceDraft(value);
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    fireEvent.click(screen.getByRole("switch", { name: "Clipboard synchronization" }));
    fireEvent.click(screen.getByRole("radio", { name: "Follow window" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const saveCount = saves().length;
    const capsule = await f.capture(source);
    expect(f.password.write).toHaveBeenLastCalledWith(value, passwordIdentity);
    expect(capsule.fields["rdp.login"]).toMatchObject({ domain: "DRAFT" });
    expect(capsule.fields["rdp.remember"]).toBe(false);
    expect(capsule.fields["rdp.password"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(capsule)).not.toContain("unsent-secret");
    expect(JSON.stringify(viewStateSnapshot())).not.toContain("unsent-secret");

    const destination = f.mount(capsule, false);
    await ready(destination.controller);
    expect(loads()).toHaveLength(1);
    fireEvent.submit(destination.container.querySelector("form")!);
    expect(rdpApi.connect).toHaveBeenCalledOnce();
    destination.activate();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false),
    );
    expect(screen.getByLabelText("Password")).toHaveProperty("value", value);
    expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "DRAFT");
    expect(screen.queryByRole("switch", { name: "Remember password" })).toBeNull();
    expect(destination.controller.capture().fields["rdp.remember"]).toBe(false);
    expect(loads()).toHaveLength(1);
    expect(rdpApi.connect).toHaveBeenCalledOnce();
    expect(saves()).toHaveLength(saveCount);
    const restored = destination.controller.capture();
    for (const key of ["rdp.login", "rdp.remember", "rdp.display", "rdp.options", "rdp.defaults"])
      expect(restored.fields[key]).toEqual(capsule.fields[key]);

    // A second move must retain the same draft without another vault load.
    const returned = f.mount(await f.capture(destination), false);
    await ready(returned.controller);
    returned.activate();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false),
    );
    expect(screen.getByLabelText("Password")).toHaveProperty("value", value);
    expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "DRAFT");
    expect(loads()).toHaveLength(1);
  });

  it("loads the saved profile after moving a source that has never hydrated", async () => {
    const f = fixture();
    const source = f.mount(undefined, false);
    await ready(source.controller);
    const capsule = await f.capture(source);
    expect(loads()).toHaveLength(0);
    const destination = f.mount(capsule, false);
    await ready(destination.controller);
    expect(loads()).toHaveLength(0);
    destination.activate();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "SAVED");
    expect(loads()).toHaveLength(1);
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it("retries an interrupted source load in the destination and ignores its late result", async () => {
    const f = fixture();
    let finish!: (value: DesktopHostProfile) => void;
    vi.mocked(rdpApi.profile).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const source = f.mount();
    await ready(source.controller);
    expect(loads()).toHaveLength(1);
    const capsule = await f.capture(source);
    const destination = f.mount(capsule, false);
    await ready(destination.controller);
    destination.activate();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret"),
    );
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "current-draft" } });
    await act(async () => finish({ ...profile, password: "stale-result" }));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "current-draft");
    expect(loads()).toHaveLength(2);
    expect(rdpApi.connect).not.toHaveBeenCalled();
  });

  it.each(["missing", "rejected"])(
    "rejects a hydrated handoff when private transport is %s",
    async (failure) => {
      const f = fixture();
      const capsule = await f.capture(await f.sourceDraft("unsent-secret"));
      f.clearPrivate();
      if (failure === "rejected") f.password.read.mockRejectedValueOnce(new Error("stale lease"));
      const destination = f.mount(capsule, false);
      await waitFor(() => expect(useToasts.getState().items.length).toBeGreaterThan(0));
      await expect(
        destination.controller.waitReady(new AbortController().signal),
      ).rejects.toBeDefined();
      destination.activate();
      await act(async () => {});
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
      expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", true);
      expect(loads()).toHaveLength(1);
      expect(rdpApi.connect).toHaveBeenCalledOnce();
      await expect(destination.controller.captureAsync()).rejects.toBeDefined();
    },
  );

  it.each(["security revocation", "connection admission", "later identity flush"])(
    "rejects staging but recovers an owned remount after %s invalidates the captured receipt",
    async (reason) => {
      const f = fixture();
      const capsule = await f.capture(await f.sourceDraft("unsent-secret"));
      if (reason === "later identity flush")
        await f.password.write("another-identity-secret", {
          ...passwordIdentity,
          username: "other",
        });
      else f.clearPrivate();
      const staged = f.mount(capsule, false);
      await waitFor(() => expect(useToasts.getState().items.length).toBeGreaterThan(0));
      await expect(staged.controller.waitReady(new AbortController().signal)).rejects.toBeDefined();
      staged.unmount();
      // A new empty flush is a new draft, and cannot revive an old capsule.
      await f.password.write("", passwordIdentity);
      const remounted = f.mount(capsule);
      await ready(remounted.controller);
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
      expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false);
      expect(screen.getByLabelText("Password")).toHaveProperty("disabled", false);
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "DRAFT");
      expect(loads()).toHaveLength(1);
      expect(rdpApi.connect).toHaveBeenCalledOnce();
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "reentered" } });
      const next = f.mount(await f.capture(remounted), false);
      await ready(next.controller);
      next.activate();
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "reentered");
      expect(loads()).toHaveLength(1);
    },
  );

  it.each([false, true])(
    "rejects security revocation during staging with read already complete=$0",
    async (complete) => {
      const f = fixture();
      const capsule = await f.capture(await f.sourceDraft("unsent-secret"));
      let finish!: (value: string) => void;
      if (!complete)
        f.password.read.mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve;
          }),
        );
      const destination = f.mount(capsule, false);
      if (complete) await ready(destination.controller);
      f.clearPrivate();
      act(() => securityListeners.forEach((changed) => changed()));
      if (!complete) await act(async () => finish("unsent-secret"));
      await waitFor(() => expect(useToasts.getState().items.length).toBeGreaterThan(0));
      await expect(
        destination.controller.waitReady(new AbortController().signal),
      ).rejects.toBeDefined();
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
      destination.activate();
      await act(async () => {});
      expect(loads()).toHaveLength(1);
      expect(rdpApi.connect).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { label: "Host", edited: "edited.test", original: target.host },
    { label: "Port", edited: "3390", original: String(target.port) },
    { label: "User", edited: "another-login", original: target.username },
  ])(
    "invalidates transferred hydration when $label changes",
    async ({ label, edited, original }) => {
      const f = fixture();
      const capsule = await f.capture(await f.sourceDraft("unsent-secret"));
      const destination = f.mount(capsule, false);
      await ready(destination.controller);
      destination.activate();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false),
      );
      fireEvent.change(screen.getByLabelText(label), { target: { value: edited } });
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
      fireEvent.change(screen.getByLabelText(label), { target: { value: original } });
      await waitFor(() => expect(loads()).toHaveLength(2));
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "vault-secret");
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "SAVED");
      expect(rdpApi.connect).toHaveBeenCalledOnce();
    },
  );

  it("rejects a transferred completion for another saved host ID", async () => {
    const f = fixture();
    const capsule = await f.capture(await f.sourceDraft("unsent-secret"));
    const destination = f.mount(capsule, false);
    await ready(destination.controller);
    let finish!: (value: DesktopHostProfile) => void;
    vi.mocked(rdpApi.profile).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    destination.retarget({ ...target, hostId: "replacement" });
    await waitFor(() => expect(loads()).toHaveLength(2));
    expect(loads().at(-1)?.[0].target.hostId).toBe("replacement");
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", true);
    await act(async () => finish({ ...profile, password: "replacement-secret" }));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "replacement-secret");
    expect(rdpApi.connect).toHaveBeenCalledOnce();
  });

  it.each(["Host", "Port", "User"])(
    "discards a late private password after editing %s",
    async (label) => {
      const f = fixture();
      const capsule = await f.capture(await f.sourceDraft("unsent-secret"));
      let finish!: (value: string) => void;
      f.password.read.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const destination = f.mount(capsule);
      fireEvent.change(screen.getByLabelText(label), {
        target: { value: label === "Port" ? "3390" : "edited" },
      });
      await act(async () => finish("unsent-secret"));
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
      expect(loads()).toHaveLength(1);
      expect(rdpApi.connect).toHaveBeenCalledOnce();
      expect(screen.queryByRole("switch", { name: "Remember password" })).toBeNull();
      await ready(destination.controller);
    },
  );

  it("blocks movement when the private source flush fails", async () => {
    const f = fixture();
    const source = await f.sourceDraft("unsent-secret");
    source.hide();
    f.password.write.mockRejectedValueOnce(new Error("stale lease"));
    await expect(source.controller.captureAsync()).rejects.toThrow("stale lease");
    source.activate();
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "unsent-secret");
    expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "DRAFT");
    expect(loads()).toHaveLength(1);
  });

  it.each(["Host", "Port", "User"])(
    "preserves an unfinished %s edit without restoring saved credentials",
    async (label) => {
      const f = fixture();
      const source = await f.sourceDraft("unsent-secret");
      fireEvent.change(screen.getByLabelText(label), { target: { value: "" } });
      fireEvent.change(screen.getByLabelText("Password"), {
        target: { value: "edited-identity-draft" },
      });
      const capsule = await f.capture(source);
      const destination = f.mount(capsule, false);
      await ready(destination.controller);
      destination.activate();
      await act(async () => {});
      expect(screen.getByLabelText(label)).toHaveProperty("value", "");
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "edited-identity-draft");
      expect(screen.getByLabelText("Domain (optional)")).toHaveProperty("value", "DRAFT");
      expect(loads()).toHaveLength(1);
      expect(rdpApi.connect).toHaveBeenCalledOnce();
    },
  );

  it("invalidates transferred hydration on lock/unlock instead of reviving the private draft", async () => {
    const f = fixture();
    const capsule = await f.capture(await f.sourceDraft("unsent-secret"));
    const destination = f.mount(capsule, false);
    await ready(destination.controller);
    destination.activate();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false),
    );
    destination.hide();
    f.clearPrivate();
    act(() => securityListeners.forEach((changed) => changed()));
    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
    act(() => securityListeners.forEach((changed) => changed()));
    vi.mocked(rdpApi.profile).mockResolvedValueOnce({ ...profile, password: "unlocked-secret" });
    destination.activate();
    await waitFor(() =>
      expect(screen.getByLabelText("Password")).toHaveProperty("value", "unlocked-secret"),
    );
    expect(loads()).toHaveLength(2);
    expect(rdpApi.connect).toHaveBeenCalledOnce();
  });
});
