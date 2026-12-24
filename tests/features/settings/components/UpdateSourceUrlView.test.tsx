import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { UpdateSourceUrlView } from "@/features/settings/components/UpdateSourceUrlView";

const draft = "https://updates.example.com/更新/{channel}/latest.json";

function renderView(update = vi.fn(async () => true)) {
  render(
    <UpdateSourceUrlView
      value=""
      source="custom"
      saving={false}
      updatesBusy={false}
      onReset={vi.fn()}
      update={update}
    />,
  );
  return { input: screen.getByRole("textbox") as HTMLInputElement, update };
}

describe("UpdateSourceUrlView keyboard input", () => {
  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "does not apply a URL while confirming IME text %j",
    (ime) => {
      const { input, update } = renderView();
      fireEvent.change(input, { target: { value: draft } });
      fireEvent.keyDown(input, { key: "Enter", ...ime });
      expect(update).not.toHaveBeenCalled();
      expect(input.value).toBe(draft);
    },
  );

  it("keeps the draft while IME Escape cancels composition", () => {
    const { input } = renderView();
    fireEvent.change(input, { target: { value: draft } });
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(input.value).toBe(draft);
  });

  it("keeps ordinary Enter apply and Escape draft clearing", async () => {
    const { input, update } = renderView();
    fireEvent.change(input, { target: { value: draft } });
    await act(async () => fireEvent.keyDown(input, { key: "Enter" }));
    expect(update).toHaveBeenCalledWith({ updateSourceUrl: draft });

    fireEvent.change(input, { target: { value: `${draft}?next` } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
  });
});
