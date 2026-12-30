import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { state } from "../../store/workspace/workspace.testSupport";
import { useNavigation } from "@/store/workspace/navigation";
import { TourHost } from "@/features/tour/TourHost";
import TourDialog from "@/features/tour/TourDialog";
import { useSecurity, type SecurityStatus } from "@/features/security/api";
import { openTour, useTour } from "@/features/tour/state";
import { WelcomePage } from "@/features/welcome/WelcomePage";
import { HostEditor } from "@/features/hosts/editor/HostEditor";
import { useWorkspace } from "@/store/workspace";
import { ActivityBar } from "@/components/layout/sidebar/ActivityBar";
import { api } from "@/lib/api/ipc";
import i18n from "@/i18n/i18n";

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  useTour.setState({ open: false, last: null });
  useSecurity.setState({ status: null });
  state().ensureWelcome();
});

function Draft() {
  const tab = useWorkspace((s) => s.tabs.find((tab) => tab.id === s.activeId));
  if (!tab?.hostEdit) return null;
  return (
    <div data-content-tab-id={tab.id}>
      <HostEditor key={tab.id} tabId={tab.id} edit={tab.hostEdit} />
    </div>
  );
}

function guide() {
  const dialog = screen.getByRole("dialog");
  const scope = within(dialog);
  return {
    scope,
    click(label: string) {
      fireEvent.click(scope.getByRole("button", { name: label }));
    },
    jump(title: string) {
      fireEvent.change(scope.getByRole("combobox"), { target: { value: title } });
      fireEvent.click(scope.getByText(title));
    },
  };
}

describe("the tour directory and coach", () => {
  it("opens from Welcome and the settings menu, resumes on demand and exits on lock", async () => {
    render(
      <StrictMode>
        <ActivityBar />
        <WelcomePage />
        <TourHost />
      </StrictMode>,
    );
    const launch = screen.getByRole("button", { name: i18n.t("tour.title") });
    launch.focus();
    fireEvent.click(launch);
    await screen.findByRole("dialog", { name: i18n.t("tour.title") });
    guide().click(i18n.t("tour.start"));
    expect(guide().scope.getByText(i18n.t("tour.steps.activity.title"))).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(useTour.getState().last).toBe("palette");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft", isComposing: true });
    expect(useTour.getState().last).toBe("palette");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(launch));
    fireEvent.click(
      within(screen.getByRole("navigation")).getByRole("button", { name: i18n.t("nav.settings") }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: i18n.t("tour.title") }));
    guide().click(i18n.t("tour.resume"));
    expect(guide().scope.getByText(i18n.t("tour.steps.palette.title"))).toBeTruthy();
    act(() => useSecurity.setState({ status: { locked: true } as SecurityStatus }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useTour.getState().open).toBe(false);
  });

  it("supports keyboard search, empty results and Escape order, including composition", () => {
    openTour();
    render(<TourDialog />);
    const input = guide().scope.getByRole("combobox");
    fireEvent.change(input, { target: { value: "nothing-like-this" } });
    expect(screen.getByRole("status").textContent).toBe(i18n.t("tour.noMatches"));
    fireEvent.keyDown(input, { key: "Enter" });
    expect(useTour.getState().last).toBeNull();
    fireEvent.change(input, { target: { value: "RDP" } });
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1]!.id);
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(useTour.getState().last).toBeNull();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(useTour.getState().last).toBe("rdp");
    guide().click(i18n.t("tour.contents"));
    const restored = guide().scope.getByRole("combobox") as HTMLInputElement;
    expect(restored.value).toBe("RDP");
    fireEvent.keyDown(restored, { key: "Escape" });
    expect(restored.value).toBe("");
    expect(useTour.getState().open).toBe(true);
    fireEvent.keyDown(restored, { key: "Escape" });
    expect(useTour.getState().open).toBe(false);
  });

  it("leaves the protocol form open by default and restores the original page on request", async () => {
    const geometry = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    geometry.mockImplementation(function (this: HTMLElement) {
      return this.matches(".host-form__protocol")
        ? new DOMRect(20, 120, 185, 66)
        : this.matches(".td-dialog")
          ? new DOMRect(0, 0, 350, 270)
          : new DOMRect();
    });
    const credential = vi.spyOn(api, "credentialStatus");
    const route = vi.spyOn(api, "connectionRoute");
    openTour();
    render(
      <>
        <Draft />
        <TourHost />
      </>,
    );
    await screen.findByRole("dialog");
    guide().jump(i18n.t("tour.steps.rdp.title"));
    expect(screen.getByRole("radio", { name: "RDP" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText(i18n.t("host.port")) as HTMLInputElement).value).toBe("3389");
    guide().click(i18n.t("tour.returnToPage"));
    expect(state().tabs.map(({ id }) => id)).toEqual(["page:welcome"]);
    act(() => openTour());
    guide().jump(i18n.t("tour.steps.vnc.title"));
    expect((screen.getByLabelText(i18n.t("host.port")) as HTMLInputElement).value).toBe("5900");
    const vnc = screen.getByRole("radio", { name: "VNC" });
    vnc.focus();
    expect(document.activeElement).toBe(vnc);
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
    expect(useTour.getState().open).toBe(true);
    guide().click(i18n.t("tour.exit"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(vnc));
    expect(state().tabs.at(-1)?.hostEdit).toMatchObject({ protocol: "vnc", dirty: false });
    expect(credential).not.toHaveBeenCalled();
    expect(route).not.toHaveBeenCalled();
  });

  it("jumps by chapter, keeps navigation usable without anchors and clears resume at completion", async () => {
    openTour();
    render(<TourHost />);
    const nav = await screen.findByRole("navigation", { name: i18n.t("tour.contents") });
    fireEvent.click(within(nav).getByText(i18n.t("tour.chapters.security")));
    guide().click(i18n.t("tour.startChapter"));
    expect(useTour.getState().last).toBe("trusted");
    expect(useNavigation.getState().settingsSection).toBe("security");
    expect(screen.getByText(i18n.t("tour.noTarget"))).toBeTruthy();
    guide().click(i18n.t("tour.back"));
    expect(useTour.getState().last).toBe("permissions");
    guide().click(i18n.t("tour.nextChapter"));
    expect(useTour.getState().last).toBe("trusted");
    guide().click(i18n.t("tour.contents"));
    guide().jump(i18n.t("tour.steps.updates.title"));
    guide().click(i18n.t("tour.finish"));
    expect(useTour.getState()).toMatchObject({ open: false, last: null });
    expect(state().activeId).toBe("page:settings");
  });

  it("shows a prerequisite for a new workspace and follows a late mount without clicking it", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches("[data-tour=add-forward]") ? new DOMRect(20, 50, 120, 27) : new DOMRect();
    });
    const click = vi.fn();
    openTour();
    const view = render(<TourHost />);
    await screen.findByRole("dialog");
    guide().jump(i18n.t("tour.steps.remote.title"));
    expect(screen.getByText(i18n.t("tour.needsForward"))).toBeTruthy();
    expect(
      guide().scope.getByRole("button", { name: i18n.t("tour.steps.forwardHost.title") }),
    ).toBeTruthy();
    view.rerender(
      <>
        <TourHost />
        <button data-tour="add-forward" onClick={click}>
          Add
        </button>
      </>,
    );
    await waitFor(() => expect(screen.queryByText(i18n.t("tour.needsForward"))).toBeNull());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText("Add")));
    expect(click).not.toHaveBeenCalled();
  });

  it("keeps the lesson open while using highlighted settings and protects edits on return", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches("#settings-security-protection, input")
        ? new DOMRect(50, 120, 180, 50)
        : new DOMRect();
    });
    openTour();
    render(
      <>
        <div className="app" data-content-tab-id="page:settings">
          <fieldset id="settings-security-protection">
            <legend>Protection</legend>
            <input aria-label="New password" type="password" />
          </fieldset>
        </div>
        <TourHost />
      </>,
    );
    await screen.findByRole("dialog");
    guide().jump(i18n.t("tour.steps.lock.title"));
    const input = screen.getByLabelText("New password");
    const next = guide().scope.getByRole("button", { name: i18n.t("tour.next") });
    fireEvent.keyDown(next, { key: "Tab" });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(next);
    fireEvent.keyDown(next, { key: "Tab" });
    expect(document.activeElement).toBe(input);
    fireEvent.input(input, { target: { value: "draft" } });
    fireEvent.keyDown(input, { key: "ArrowRight" });
    expect(useTour.getState()).toMatchObject({ open: true, last: "lock" });
    guide().click(i18n.t("tour.returnToPage"));
    expect(state().activeId).toBe("page:welcome");
    expect(state().tabs.some((tab) => tab.id === "page:settings")).toBe(true);
  });
});
