import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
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
      fields={[
        { key: "tag", label: "Tag", values: [{ value: "a,b", label: "Comma tag" }] },
        { key: "id", label: "By ID" },
      ]}
    />
  );
}

describe("shared search field", () => {
  it("can omit the filter menu for a plain catalogue search", () => {
    render(
      <SearchField value="" onChange={vi.fn()} hideFilterMenu aria-label="Catalogue search" />,
    );
    expect(screen.getByRole("search").querySelector(".td-search__filter")).toBeNull();
  });
  it("lists every declared field and inserts only its editable key", async () => {
    render(<Fixture />);
    const input = screen.getByRole("textbox", { name: "Search fixture" }) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Filter presets" }));
    expect(screen.getByRole("menuitem", { name: "tag" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "id" }));
    expect(input.value).toBe('hello "@tag:literal" @id:');
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("highlights only values of recognized qualifiers", () => {
    render(<Fixture />);
    const input = screen.getByRole("textbox", { name: "Search fixture" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '@tag:"a,b" -@id:42 bare @unknown:value' } });
    const display = input.previousElementSibling as HTMLElement;
    expect(display.querySelectorAll(".td-search__query-value")).toHaveLength(2);
    expect(display.querySelectorAll(".td-search__query-value")[0]?.textContent).toBe('"a,b"');
    expect(display.querySelectorAll(".td-search__query-value")[1]?.textContent).toBe("42");
    expect(
      [...display.querySelectorAll(".td-search__query-value")].every(
        (node) => !node.textContent?.includes("@tag:"),
      ),
    ).toBe(true);
  });

  it("keeps unfinished and unknown fields as ordinary text", () => {
    render(<Fixture />);
    const input = screen.getByRole("textbox", { name: "Search fixture" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "tag:a @tag: @unknown:value" } });
    expect(
      (input.previousElementSibling as HTMLElement).querySelectorAll(".td-search__query-value"),
    ).toHaveLength(0);
  });

  it("preserves the palette prefix and forwards scrolling while highlighting the first filter", () => {
    const onScroll = vi.fn();
    render(
      <SearchField
        aria-label="Search commands"
        value=">@id:page.welcome"
        completionQuery="@id:page.welcome"
        fields={[{ key: "id" }]}
        onChange={vi.fn()}
        onScroll={onScroll}
      />,
    );
    const input = screen.getByRole("textbox");
    const display = input.previousElementSibling!;
    expect(display.textContent).toBe(">@id:page.welcome");
    expect(display.querySelector(".td-search__query-value")?.textContent).toBe("page.welcome");
    fireEvent.scroll(input, { target: { scrollLeft: 72 } });
    expect(display.scrollLeft).toBe(72);
    expect(onScroll).toHaveBeenCalledOnce();
  });

  it("offers shared field and bounded value completions while excluding dynamic tags", () => {
    function CompletionFixture() {
      const [value, setValue] = useState("");
      return (
        <SearchField
          aria-label="Search fixture"
          value={value}
          onChange={setValue}
          fields={[
            { key: "tag", label: "Tag" },
            {
              key: "type",
              label: "Type",
              values: [
                { value: "file", label: "Files" },
                { value: "folder", label: "Folders" },
              ],
            },
            { key: "is", label: "Status", values: [{ value: "hidden", label: "Hidden files" }] },
          ]}
        />
      );
    }

    render(<CompletionFixture />);
    const input = screen.getByRole("textbox", { name: "Search fixture" }) as HTMLInputElement;
    fireEvent.focus(input);
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.change(input, { target: { value: "@" } });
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
      const [value, setValue] = useState(">@");
      return (
        <SearchField
          aria-label="Search fixture"
          role="combobox"
          aria-expanded="true"
          aria-controls="results"
          value={value}
          completionQuery="@"
          filterQuery=""
          fields={[{ key: "ext", label: "Extension" }]}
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

  it("keeps the published SDK filterKeys and presets behavior", () => {
    function LegacyFixture() {
      const [value, setValue] = useState("");
      return (
        <SearchField
          aria-label="Legacy search fixture"
          value={value}
          onChange={setValue}
          filterKeys={["tag", "type"]}
          presets={[
            { key: "tag", value: "Production", label: "Production" },
            { key: "type", value: "file", label: "Files" },
            { key: "type", value: "folder", label: "Folders" },
          ]}
        />
      );
    }

    render(<LegacyFixture />);
    const input = screen.getByRole("textbox", {
      name: "Legacy search fixture",
    }) as HTMLInputElement;
    fireEvent.focus(input);
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.change(input, { target: { value: "@" } });
    expect(screen.getByRole("option", { name: /@tag:/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /@type:/ })).toBeTruthy();
    fireEvent.change(input, { target: { value: "@type:" } });
    expect(screen.getByRole("option", { name: /@type:file/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /@type:folder/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /@tag:Production/ })).toBeNull();

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Filter presets" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Files/ }));
    expect(input.value).toBe("@type:file");
  });
});
