import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import "@/i18n/i18n";
import { SearchField } from "@/components/ui/form/SearchField";

function Fixture({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState('hello "@tag:literal"');
  return (
    <SearchField
      aria-label="Search fixture"
      value={value}
      onChange={setValue}
      disabled={disabled}
      filterKeys={["tag", "id"]}
      presets={[
        { key: "tag", value: "a,b", label: "Comma tag" },
        { key: "id", value: "", label: "By ID" },
      ]}
    />
  );
}

describe("shared search field", () => {
  it("edits visible qualifiers from the funnel, keeps literal text and restores input focus", async () => {
    render(<Fixture />);
    const input = screen.getByRole("textbox", { name: "Search fixture" }) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Filter presets" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Comma tag/ }));
    expect(input.value).toBe('hello "@tag:literal" @tag:"a,b"');
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.click(screen.getByRole("button", { name: "Filter presets" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear filters, keep search text" }));
    expect(input.value).toBe('hello "@tag:literal"');
  });

  it("inserts an editable prefix as an ordinary menu item and clears the whole query", () => {
    render(<Fixture />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Filter presets" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /By ID/ }));
    expect(input.value).toBe('hello "@tag:literal" @id:');
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input.value).toBe("");
  });

  it("does not mark bare fields as active and preserves them when selecting and clearing presets", () => {
    render(<Fixture />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'tag:"a,b"' } });
    const funnel = screen.getByRole("button", { name: "Filter presets" });
    expect(funnel.classList.contains("is-active")).toBe(false);
    fireEvent.click(funnel);
    expect(
      screen.getByRole("menuitemcheckbox", { name: /Comma tag/ }).getAttribute("aria-checked"),
    ).toBe("false");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Comma tag/ }));
    expect(input.value).toBe('tag:"a,b" @tag:"a,b"');
    fireEvent.click(funnel);
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear filters, keep search text" }));
    expect(input.value).toBe('tag:"a,b"');
  });

  it("offers shared field and bounded value completions while excluding dynamic tags", () => {
    function CompletionFixture() {
      const [value, setValue] = useState("");
      return (
        <SearchField
          aria-label="Search fixture"
          value={value}
          onChange={setValue}
          filterKeys={["tag", "type", "is"]}
          presets={[
            { key: "tag", value: "Production", label: "Production" },
            { key: "type", value: "file", label: "Files" },
            { key: "type", value: "folder", label: "Folders" },
            { key: "is", value: "hidden", label: "Hidden files" },
          ]}
        />
      );
    }

    render(<CompletionFixture />);
    const input = screen.getByRole("textbox", { name: "Search fixture" }) as HTMLInputElement;
    fireEvent.focus(input);
    expect(screen.getByRole("option", { name: /@tag:/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /@type:/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Production/ })).toBeNull();
    fireEvent.change(input, { target: { value: "@type:" } });
    expect(screen.getByRole("option", { name: /@type:file/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /@type:folder/ })).toBeTruthy();
    fireEvent.change(input, { target: { value: "@is:" } });
    expect(screen.getByRole("option", { name: /@is:hidden/ })).toBeTruthy();
  });

  it("completes a mode-prefixed query and preserves the result list relationship", () => {
    function CompletionFixture() {
      const [value, setValue] = useState(">");
      return (
        <SearchField
          aria-label="Search fixture"
          role="combobox"
          aria-expanded="true"
          aria-controls="results"
          value={value}
          completionQuery=""
          filterQuery=""
          filterKeys={["ext"]}
          onChange={setValue}
          onFilterChange={(query) => setValue(`>${query}`)}
        />
      );
    }

    render(<CompletionFixture />);
    const input = screen.getByRole("combobox", { name: "Search fixture" }) as HTMLInputElement;
    fireEvent.focus(input);
    const controls = input.getAttribute("aria-controls") ?? "";
    expect(controls).toContain("results");
    expect(controls.split(" ")).toHaveLength(2);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe(">@ext:");
  });

  it("disables presets and clear actions along with the input", () => {
    render(<Fixture disabled />);
    expect((screen.getByRole("textbox") as HTMLInputElement).disabled).toBe(true);
    for (const button of screen.getAllByRole("button"))
      expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});
