import "@/i18n/i18n";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SecuritySettings } from "@/features/security/SecuritySettings";
import { useSecurity, type securityApi, type SecurityStatus } from "@/features/security/api";
import { createPanelViewState, PanelViewStateScope } from "@/lib/panels/state/viewState";
import { useSettingsBusyGuard } from "@/features/settings/window/SettingsDraftScope";
import i18n from "@/i18n/i18n";

function status(): SecurityStatus {
  return {
    mode: "unified",
    enabled: false,
    locked: false,
    generation: 1,
    policy: {
      unlock: "password",
      idleSeconds: null,
      lockOnScreen: true,
      lockOnSleep: true,
      digits: 6,
      period: 30,
      backupCount: 10,
    },
    totpEnabled: false,
    backupRemaining: 0,
    systemAvailable: false,
    migrationPending: 0,
    migrationCompleted: 0,
    migrationTarget: null,
    retryAfter: 0,
    retiredDevicePending: false,
  };
}
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useSecurity.setState({ status: status(), refresh: vi.fn(async () => {}) });
});

it("keeps password drafts and recovery setup local while blocking presentation capture", async () => {
  const request = vi.fn<typeof securityApi.request>().mockResolvedValue({
    id: "setup",
    recoveryKey: "private-recovery",
    backupCodes: [],
    secret: null,
    uri: null,
    qrSvg: null,
  });
  const services = { request: request as typeof securityApi.request, lock: vi.fn(async () => {}) };
  const controller = createPanelViewState();
  render(
    <PanelViewStateScope controller={controller}>
      <SecuritySettings services={services} useBusyGuard={useSettingsBusyGuard} />
    </PanelViewStateScope>,
  );
  expect(JSON.stringify(controller.capture())).not.toContain("private");
  fireEvent.change(screen.getByLabelText(i18n.t("appSecurity.newPassword")), {
    target: { value: "private-password" },
  });
  fireEvent.change(screen.getByLabelText(i18n.t("appSecurity.repeatPassword")), {
    target: { value: "private-password" },
  });
  expect(() => controller.capture()).toThrow();
  fireEvent.click(screen.getByRole("button", { name: i18n.t("appSecurity.enableProtection") }));
  await screen.findByDisplayValue("private-recovery");
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({ action: "protect", password: "private-password" }),
  );
  expect(() => controller.capture()).toThrow();
  // A lock generation clears setup material and drafts before rendering it again.
  await act(async () => useSecurity.setState({ status: { ...status(), generation: 2 } }));
  expect(screen.queryByDisplayValue("private-recovery")).toBeNull();
  expect(screen.getByLabelText(i18n.t("appSecurity.newPassword"))).toHaveProperty("value", "");
  expect(JSON.stringify(controller.capture())).not.toContain("private");
});

it("runs credential-mode preview and migration from the displayed security page", async () => {
  const request = vi.fn<typeof securityApi.request>();
  request.mockResolvedValueOnce({ count: 2 });
  request.mockResolvedValueOnce(undefined);
  request.mockResolvedValueOnce({ done: true });
  render(
    <SecuritySettings
      services={{ request: request as typeof securityApi.request, lock: vi.fn(async () => {}) }}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(i18n.t("appSecurity.original")) }));
  fireEvent.click(screen.getByRole("button", { name: i18n.t("appSecurity.preview") }));
  await screen.findByText(i18n.t("appSecurity.previewCount", { count: 2 }));
  fireEvent.click(screen.getByRole("button", { name: i18n.t("appSecurity.migrate") }));
  await waitFor(() => expect(request).toHaveBeenCalledWith({ action: "migrationStep" }));
  expect(request).toHaveBeenCalledWith({ action: "migrate", target: "original" });
});

it("surfaces native failures beside the security controls", async () => {
  const request = vi.fn(async () => {
    throw new Error("appSecurity.changed");
  });
  render(
    <SecuritySettings
      services={{ request: request as typeof securityApi.request, lock: vi.fn(async () => {}) }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: i18n.t("appSecurity.protectKeys") }));
  const error = await screen.findByRole("alert");
  expect(error.textContent).toBe(i18n.t("appSecurity.changed"));
});

it("reports completion of managed key protection and groups authenticator parameters", async () => {
  const request = vi.fn<typeof securityApi.request>().mockResolvedValue(undefined);
  useSecurity.setState({ status: { ...status(), enabled: true } });
  render(
    <SecuritySettings
      services={{ request: request as typeof securityApi.request, lock: vi.fn(async () => {}) }}
    />,
  );
  const group = screen.getByRole("group", { name: i18n.t("appSecurity.totp") });
  expect(group.contains(screen.getByText(i18n.t("appSecurity.backupCount")))).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: i18n.t("appSecurity.protectKeys") }));
  await screen.findByText(i18n.t("appSecurity.protectKeysDone"));
});

it("does not expose TOTP parameters until password protection is enabled", async () => {
  render(
    <SecuritySettings
      services={{ request: vi.fn() as typeof securityApi.request, lock: vi.fn(async () => {}) }}
    />,
  );
  const group = screen.getByRole("group", { name: i18n.t("appSecurity.totp") });
  expect(within(group).queryByText(i18n.t("appSecurity.digits"))).toBeNull();
  expect(within(group).queryByText(i18n.t("appSecurity.period"))).toBeNull();
  expect(within(group).getByText(i18n.t("appSecurity.totpRequiresProtection"))).toBeTruthy();
  expect(
    within(group)
      .getByRole("button", { name: i18n.t("appSecurity.enableTotp") })
      .matches(":disabled"),
  ).toBe(true);
  await act(async () =>
    useSecurity.setState({ status: { ...status(), enabled: true, generation: 2 } }),
  );
  const digits = within(group).getByRole("button", { name: i18n.t("appSecurity.digits") });
  fireEvent.click(digits);
  fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: "8" }));
  expect(digits.textContent).toBe("8");
});
