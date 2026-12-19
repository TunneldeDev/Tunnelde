import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NumericChoice } from "@/features/settings/components/NumericChoice";
import { PreferenceRow } from "@/features/settings/components/PreferenceRow";
import { SETTINGS_CATALOG, type SettingKey } from "@/features/settings/catalog";
import { createDefaultSettings } from "@/lib/prefs/defaults";
import type { SettingsPatch } from "@/lib/api/types";
import { useSettings } from "@/store/preferences/settings";
import i18n from "@/i18n/i18n";

describe("preference numeric units", () => {
  const defaults = createDefaultSettings("windows");
  const update = vi.fn(async (patch: SettingsPatch) => {
    useSettings.setState((state) => ({ settings: { ...state.settings, ...patch } }));
    return true;
  });

  beforeEach(async () => {
    await i18n.changeLanguage("en-US");
    update.mockClear();
    useSettings.setState({ settings: { ...defaults }, update });
  });

  function renderPreference(key: SettingKey, value: number) {
    const definition = SETTINGS_CATALOG.find((item) => item.key === key)!;
    const label = i18n.t(definition.label);
    function Row() {
      const settings = useSettings((state) => state.settings);
      return (
        <PreferenceRow
          definition={definition}
          settings={settings}
          defaults={defaults}
          onReset={() => {}}
          resetVersion={0}
          theme="dark"
        />
      );
    }
    useSettings.setState({ settings: { ...defaults, [key]: value } });
    render(<Row />);
    return label;
  }

  describe.each<[SettingKey, number]>([
    ["transferConcurrency", 8],
    ["transferRequests", 64],
    ["editorTabSize", 16],
  ])("unitless %s", (key, max) => {
    it("omits unit selectors for unitless counts while preserving choices and validation", () => {
      const label = renderPreference(key, 4);
      fireEvent.click(screen.getByRole("button", { name: label }));
      fireEvent.click(screen.getByRole("option", { name: i18n.t("settings.customValue") }));
      expect(
        screen.queryByRole("button", { name: i18n.t("settings.unitFor", { name: label }) }),
      ).toBeNull();
      expect(screen.queryByText("×")).toBeNull();
      const input = screen.getByRole("spinbutton") as HTMLInputElement;
      expect(input.min).toBe("1");
      expect(input.max).toBe(String(max));
      for (const value of ["0", String(max + 1), "2.5"]) {
        fireEvent.change(input, { target: { value } });
        fireEvent.blur(input);
        expect(screen.getByRole("alert")).toBeTruthy();
        expect(update).not.toHaveBeenCalled();
      }
      fireEvent.change(input, { target: { value: "3" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(update).toHaveBeenLastCalledWith({ [key]: 3 });
      expect(screen.queryByRole("alert")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: label }));
      fireEvent.click(screen.getByRole("option", { name: "4" }));
      expect(update).toHaveBeenLastCalledWith({ [key]: 4 });
      expect(screen.queryByRole("spinbutton")).toBeNull();
      if (key !== "editorTabSize") {
        fireEvent.click(screen.getByRole("button", { name: label }));
        fireEvent.click(screen.getByRole("option", { name: i18n.t("settings.transferAutomatic") }));
        expect(update).toHaveBeenLastCalledWith({ [key]: 0 });
      }
    });
  });

  describe.each<SettingKey>(["transferConcurrency", "transferRequests", "editorTabSize"])(
    "existing unitless %s",
    (key) => {
      it("opens existing non-preset counts without a unit selector and commits on blur", () => {
        const label = renderPreference(key, 3);
        const input = screen.getByRole("spinbutton") as HTMLInputElement;
        expect(input.value).toBe("3");
        expect(
          screen.queryByRole("button", { name: i18n.t("settings.unitFor", { name: label }) }),
        ).toBeNull();
        expect(update).not.toHaveBeenCalled();
        fireEvent.change(input, { target: { value: "5" } });
        fireEvent.blur(input);
        expect(update).toHaveBeenLastCalledWith({ [key]: 5 });
      });
    },
  );

  describe.each<[SettingKey, number, string, string, string, number]>([
    ["transferChunkKib", 1024, "MiB", "1", "1.5", 1536],
    ["transferUploadLimitKib", 1024, "MiB/s", "1", "1.5", 1536],
    ["transferDownloadLimitKib", 1024, "MiB/s", "1", "1.5", 1536],
    ["monitorIntervalMs", 1500, "ms", "1500", "2500", 2500],
  ])("real units for %s", (key, value, unit, displayed, edited, saved) => {
    it("retains real units and base-value conversion", () => {
      const label = renderPreference(key, value);
      if (key === "transferChunkKib") {
        fireEvent.click(screen.getByRole("button", { name: label }));
        fireEvent.click(screen.getByRole("option", { name: i18n.t("settings.customValue") }));
      }
      fireEvent.click(
        screen.getByRole("button", { name: i18n.t("settings.unitFor", { name: label }) }),
      );
      fireEvent.click(screen.getByRole("option", { name: unit }));
      expect(update).not.toHaveBeenCalled();
      const input = screen.getByRole("spinbutton") as HTMLInputElement;
      expect(input.value).toBe(displayed);
      fireEvent.change(input, { target: { value: edited } });
      fireEvent.blur(input);
      expect(update).toHaveBeenLastCalledWith({ [key]: saved });
    });
  });
});

it("retains a single real unit and its base-value conversion", () => {
  const changed = vi.fn();
  render(
    <NumericChoice
      stateKey="duration"
      label="Duration"
      value={120000}
      min={60000}
      max={3600000}
      units={[{ label: "min", factor: 60000 }]}
      onChange={changed}
    />,
  );
  expect(
    screen.getByRole("button", { name: i18n.t("settings.unitFor", { name: "Duration" }) })
      .textContent,
  ).toContain("min");
  const input = screen.getByRole("spinbutton") as HTMLInputElement;
  expect(input.value).toBe("2");
  fireEvent.change(input, { target: { value: "2.5" } });
  fireEvent.blur(input);
  expect(changed).toHaveBeenCalledWith(150000);
});

it("converts speed units without changing the persisted speed on unit selection", async () => {
  await i18n.changeLanguage("en-US");
  const changed = vi.fn();
  function Control() {
    const [value, setValue] = useState(1024);
    return (
      <NumericChoice
        stateKey="speed"
        label="Speed"
        value={value}
        min={0}
        max={1048576}
        units={[
          { label: "KiB/s", factor: 1 },
          { label: "MiB/s", factor: 1024 },
        ]}
        onChange={(next) => {
          changed(next);
          setValue(next);
        }}
      />
    );
  }
  render(<Control />);
  fireEvent.click(screen.getByRole("button", { name: "Unit for Speed" }));
  fireEvent.click(screen.getByRole("option", { name: "MiB/s" }));
  expect(changed).not.toHaveBeenCalled();
  expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("1");
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1.5" } });
  fireEvent.blur(screen.getByRole("spinbutton"));
  expect(changed).toHaveBeenLastCalledWith(1536);
});

describe("custom transfer choices", () => {
  it("opens an input for a non-preset value and rejects an out-of-range edit", () => {
    const changed = vi.fn();
    render(
      <NumericChoice
        stateKey="workers"
        label="Workers"
        value={3}
        min={1}
        max={8}
        options={[
          { value: "0", label: "Automatic" },
          { value: "4", label: "4" },
        ]}
        onChange={changed}
      />,
    );
    const input = screen.getByRole("spinbutton");
    expect((input as HTMLInputElement).value).toBe("3");
    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.blur(input);
    expect(changed).toHaveBeenCalledWith(5);
  });
});

it("opens a custom idle value and persists the chosen number of seconds", async () => {
  await i18n.changeLanguage("en-US");
  const changed = vi.fn();
  const { SecurityParameters } = await import("@/features/security/SecurityParameters");
  render(
    <SecurityParameters
      section="protection"
      value={{
        unlock: "password",
        idleSeconds: 900,
        lockOnScreen: true,
        lockOnSleep: true,
        digits: 6,
        period: 30,
        backupCount: 10,
      }}
      onChange={changed}
      systemAvailable={false}
    />,
  );
  expect(screen.queryByRole("spinbutton")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Lock when idle" }));
  fireEvent.click(screen.getByRole("option", { name: i18n.t("settings.customValue") }));
  const input = screen.getByRole("spinbutton");
  fireEvent.change(input, { target: { value: "2.5" } });
  fireEvent.blur(input);
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ idleSeconds: 150 }));
});
