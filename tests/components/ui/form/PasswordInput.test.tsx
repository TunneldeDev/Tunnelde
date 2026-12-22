import { createRef, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

import "@/i18n/i18n";
import { PasswordInput } from "@/components/ui/form/PasswordInput";

describe("PasswordInput", () => {
  it("offers reveal only for a nonempty password and masks new input after clearing", () => {
    const change = vi.fn();
    render(<PasswordInput aria-label="Secret" onChange={change} />);
    const input = screen.getByLabelText<HTMLInputElement>("Secret");
    expect(screen.queryByRole("button", { name: "Show password" })).toBeNull();
    expect(input.type).toBe("password");

    fireEvent.change(input, { target: { value: "first" } });
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input.type).toBe("text");
    fireEvent.change(input, { target: { value: "" } });
    expect(input.type).toBe("password");
    expect(screen.queryByRole("button", { name: /password/i })).toBeNull();
    fireEvent.change(input, { target: { value: "second" } });
    expect(input.type).toBe("password");
    expect(change).toHaveBeenCalledTimes(3);
  });

  it("resets controlled visibility when a controlled password is cleared", () => {
    const reveal = vi.fn();
    function Form() {
      const [value, setValue] = useState("first");
      const [revealed, setRevealed] = useState(false);
      return (
        <>
          <PasswordInput
            aria-label="Secret"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            revealed={revealed}
            onRevealedChange={(next) => {
              reveal(next);
              setRevealed(next);
            }}
          />
          <button onClick={() => setValue("")}>Clear</button>
        </>
      );
    }
    render(<Form />);
    const input = screen.getByLabelText<HTMLInputElement>("Secret");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(input.type).toBe("password");
    expect(reveal.mock.calls).toEqual([[true], [false]]);
    fireEvent.change(input, { target: { value: "second" } });
    expect(input.type).toBe("password");
  });

  it("masks an empty value even when revealed is controlled and resets local reveal on prop clearing", () => {
    const { rerender } = render(<PasswordInput aria-label="Secret" value="" readOnly revealed />);
    const input = screen.getByLabelText<HTMLInputElement>("Secret");
    expect(input.type).toBe("password");
    expect(screen.queryByRole("button", { name: /password/i })).toBeNull();
    rerender(<PasswordInput aria-label="Secret" value="first" readOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input.type).toBe("text");
    rerender(<PasswordInput aria-label="Secret" value="" readOnly />);
    rerender(<PasswordInput aria-label="Secret" value="second" readOnly />);
    expect(input.type).toBe("password");
  });

  it.each(["", "original"])(
    "masks an uncontrolled password after a native form reset to %j",
    async (defaultValue) => {
      render(
        <form>
          <PasswordInput aria-label="Secret" defaultValue={defaultValue} />
        </form>,
      );
      const input = screen.getByLabelText<HTMLInputElement>("Secret");
      fireEvent.change(input, { target: { value: "edited" } });
      fireEvent.click(screen.getByRole("button", { name: "Show password" }));
      expect(input.type).toBe("text");
      await act(async () => input.form!.reset());
      expect(input.value).toBe(defaultValue);
      expect(input.type).toBe("password");
      expect(!!screen.queryByRole("button", { name: "Show password" })).toBe(!!defaultValue);
      fireEvent.change(input, { target: { value: "new password" } });
      expect(input.type).toBe("password");
    },
  );

  it("forwards refs, input events and copy while keeping keyboard focus and form behavior", () => {
    const ref = createRef<HTMLInputElement>();
    const inputEvent = vi.fn();
    const copy = vi.fn();
    const submit = vi.fn((event) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <PasswordInput
          ref={ref}
          aria-label="Secret"
          defaultValue="first"
          onInput={inputEvent}
          onCopy={copy}
          copyLabel="Copy secret"
        />
      </form>,
    );
    const input = screen.getByLabelText<HTMLInputElement>("Secret");
    expect(ref.current).toBe(input);
    const reveal = screen.getByRole<HTMLButtonElement>("button", { name: "Show password" });
    reveal.focus();
    fireEvent.click(reveal, { detail: 0 });
    expect(document.activeElement).toBe(reveal);
    expect(input.type).toBe("text");
    expect(reveal.type).toBe("button");
    expect(reveal.getAttribute("aria-pressed")).toBe("true");
    fireEvent.input(input, { target: { value: "" } });
    expect(inputEvent).toHaveBeenCalledOnce();
    expect(input.type).toBe("password");
    fireEvent.input(input, { target: { value: "second" } });
    expect(input.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Copy secret" }));
    expect(copy).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it("suppresses the WebView reveal button only within the shared password control", () => {
    const css = readFileSync("src/components/ui/form/passwordInput.css", "utf8");
    // jsdom does not expose the browser-owned password action. Inspect its scoped CSS rule.
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    try {
      const rules = Array.from(style.sheet!.cssRules).filter(
        (rule): rule is CSSStyleRule =>
          rule instanceof CSSStyleRule && rule.selectorText.includes("::-ms-reveal"),
      );
      expect(rules).toHaveLength(1);
      expect(rules[0]?.selectorText).toBe(".td-password-input > .td-input::-ms-reveal");
      expect(rules[0]?.style.display).toBe("none");
    } finally {
      style.remove();
    }
  });
});
