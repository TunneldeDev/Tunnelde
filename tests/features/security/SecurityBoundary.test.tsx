import "@/i18n/i18n";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SecurityBoundary } from "@/features/security/SecurityBoundary";
import { useSecurity, type SecurityStatus } from "@/features/security/api";
import i18n from "@/i18n/i18n";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/store/preferences/settings", () => ({
  useSettings: { getState: () => ({ load: vi.fn(async () => {}) }) },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
afterEach(() => {
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

it("opens main from a locked satellite and displays native failures", async () => {
  await i18n.changeLanguage("en-US");
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
  useSecurity.setState({
    status: { locked: true, enabled: true, generation: 1 } as SecurityStatus,
    refresh: vi.fn(async () => {}),
  });
  vi.mocked(invoke).mockRejectedValueOnce(new Error("appSecurity.changed"));
  render(
    <SecurityBoundary satellite>
      <div>private workspace</div>
    </SecurityBoundary>,
  );
  expect(screen.queryByText("private workspace")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: i18n.t("appSecurity.openMain") }));
  expect(invoke).toHaveBeenCalledWith("security_open_settings");
  expect((await screen.findByRole("alert")).textContent).toBe(i18n.t("appSecurity.changed"));
  expect(listen).toHaveBeenCalledWith("security-changed", expect.any(Function));
  expect(vi.mocked(listen).mock.calls.map(([name]) => name)).not.toContain(
    "security-settings-open",
  );
});
