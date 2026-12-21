import { render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RdpDisplaySettings } from "@/features/rdp/RdpDisplaySettings";
import "@/i18n/i18n";

describe("RDP display field labels", () => {
  it.each([
    { display: "custom", labels: ["Custom width", "Custom height"] },
    { display: "1920x1080", labels: ["Preset resolution"] },
  ] as const)(
    "associates labels with their own $display form even when the first is hidden",
    ({ display, labels }) => {
      const fields = () => (
        <RdpDisplaySettings
          display={display}
          customWidth={1600}
          customHeight={900}
          onDisplayChange={vi.fn()}
          onCustomWidthChange={vi.fn()}
          onCustomHeightChange={vi.fn()}
        />
      );
      const { container } = render(
        <>
          <form hidden>{fields()}</form>
          <form>{fields()}</form>
        </>,
      );
      const ids: string[] = [];
      for (const form of container.querySelectorAll("form")) {
        for (const name of labels) {
          const label = within(form).getByText(name, { selector: "label" }) as HTMLLabelElement;
          const control = label.closest(".td-field")!.querySelector("input, button")!;
          expect(label.control).toBe(control);
          expect(control.id).toBeTruthy();
          ids.push(control.id);
        }
      }
      expect(new Set(ids).size).toBe(ids.length);
    },
  );
});
