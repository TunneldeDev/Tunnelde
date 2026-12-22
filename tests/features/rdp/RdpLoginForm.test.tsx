import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RdpLoginForm } from "@/features/rdp/RdpLoginForm";
import { DEFAULT_RDP_OPTIONS } from "@/features/rdp/options";
import "@/i18n/i18n";

function props(): ComponentProps<typeof RdpLoginForm> {
  return {
    sessionId: "login",
    draft: { host: "rdp.test", port: "3389", username: "alex", domain: "" },
    setDraft: vi.fn(),
    password: "",
    setPassword: vi.fn(),
    options: DEFAULT_RDP_OPTIONS,
    saveOptions: vi.fn(),
    display: "window",
    onDisplayChange: vi.fn(),
    savedTarget: {
      hostId: "saved",
      protocol: "rdp",
      host: "rdp.test",
      port: 3389,
      username: "alex",
    },
    remember: false,
    setRemember: vi.fn(),
    snapshot: {
      sessionId: "login",
      generation: 1,
      inputEpoch: 0,
      revision: 0,
      status: "disconnected",
      error: null,
      certificate: null,
    },
    pending: false,
    ready: true,
    profileReady: true,
    formError: "",
    onConnect: vi.fn(),
  };
}

describe("RDP login credentials", () => {
  it("keeps Remember immediately after the password field and before expanded Advanced", () => {
    render(<RdpLoginForm {...props()} />);
    const password = screen.getByLabelText("Password");
    const remember = screen.getByRole("switch", { name: "Remember password" });
    const advanced = screen.getByText("Advanced RDP settings").closest("details")!;
    fireEvent.click(advanced.querySelector("summary")!);
    expect(advanced.open).toBe(true);
    expect(password.closest(".td-field")?.nextElementSibling?.contains(remember)).toBe(true);
    expect(remember.closest(".td-switch-row")?.nextElementSibling).toBe(advanced);
  });

  it.each([
    { ready: false, profileReady: false },
    { ready: true, profileReady: false },
    { ready: false, profileReady: true },
  ])(
    "locks credentials during hydration $ready/$profileReady, then enables Remember",
    (loading) => {
      const value = props();
      const view = render(<RdpLoginForm {...value} {...loading} />);
      const remember = screen.getByRole("switch", { name: "Remember password" });
      expect(remember).toHaveProperty("disabled", true);
      expect(screen.getByLabelText("Password")).toHaveProperty("disabled", true);
      fireEvent.click(remember);
      expect(value.setRemember).not.toHaveBeenCalled();
      view.rerender(<RdpLoginForm {...value} />);
      expect(remember).toHaveProperty("disabled", false);
      fireEvent.click(remember);
      expect(value.setRemember).toHaveBeenCalledExactlyOnceWith(true);
    },
  );

  it("omits Remember for a one-time endpoint even with Advanced expanded", () => {
    render(<RdpLoginForm {...props()} savedTarget={null} />);
    fireEvent.click(screen.getByText("Advanced RDP settings"));
    expect(screen.queryByRole("switch", { name: "Remember password" })).toBeNull();
    expect(screen.getByLabelText("Password")).toHaveProperty("disabled", false);
  });
});
