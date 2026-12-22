import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/text/format";

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** Accessible name; also used as the tooltip-free label. */
  label: string;
  id?: string;
  className?: string;
  disabled?: boolean;
  descriptionId?: string;
  footerAction?: { label: string; onSelect: () => void };
}

const EDGE = 8;
const GAP = 4;
const TAB_STOP_SELECTOR = [
  "a[href]",
  "summary",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function focusAfter(element: HTMLElement) {
  const dialog = element.closest<HTMLElement>(".td-dialog");
  const fullscreen = element.ownerDocument.fullscreenElement;
  const scope = dialog ?? (fullscreen?.contains(element) ? fullscreen : element.ownerDocument);
  const nodes = Array.from(scope.querySelectorAll<HTMLElement>(TAB_STOP_SELECTOR)).filter(
    (node) =>
      node.tabIndex >= 0 &&
      !node.matches(":disabled") &&
      !node.closest(".td-select__popup") &&
      !node.closest("[hidden], [aria-hidden='true'], [inert]") &&
      window.getComputedStyle(node).display !== "none" &&
      window.getComputedStyle(node).visibility !== "hidden",
  );
  const next =
    nodes[nodes.indexOf(element) + 1] ?? (dialog || scope === fullscreen ? nodes[0] : element);
  (next ?? element).focus({ preventScroll: true });
}

/**
 * A listbox drawn with the app's own tokens. The native `<select>` popup is
 * rendered by the OS and cannot follow the theme, so every dropdown in the
 * product uses this instead.
 */
export function Select({
  value,
  options,
  onChange,
  label,
  id,
  className,
  disabled,
  descriptionId,
  footerAction,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [popupHost, setPopupHost] = useState<Element | null>(null);
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLSpanElement>(null);
  const listId = useId();
  const search = useRef({ text: "", at: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ top: number; left: number } | null>(null);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const current = options.find((option) => option.value === value) ?? null;
  if (disabled && open) setOpen(false);

  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!open || !buttonRef.current || !popup) return;
    const view = buttonRef.current.ownerDocument.defaultView;
    if (!view) return;
    const rect = buttonRef.current.getBoundingClientRect();
    anchor.current = { top: rect.top, left: rect.left };
    // Measure the actual options and footer before paint. They may be wider than the trigger.
    const availableWidth = Math.max(0, view.innerWidth - EDGE * 2);
    popup.style.maxWidth = `${availableWidth}px`;
    popup.style.minWidth = `${Math.min(rect.width, availableWidth)}px`;
    popup.style.maxHeight = "";
    const { width, height } = popup.getBoundingClientRect();
    const below = view.innerHeight - rect.bottom - EDGE - GAP;
    const above = rect.top - EDGE - GAP;
    const flip = height > below && above > below;
    const space = Math.max(0, flip ? above : below);
    if (height > space) popup.style.maxHeight = `${space}px`;
    popup.style.left = `${Math.max(EDGE, Math.min(rect.left, view.innerWidth - width - EDGE))}px`;
    popup.style.top = flip ? "" : `${rect.bottom + GAP}px`;
    popup.style.bottom = flip ? `${view.innerHeight - rect.top + GAP}px` : "";
  }, [open, options, footerAction]);

  useEffect(() => {
    const doc = buttonRef.current?.ownerDocument;
    const view = doc?.defaultView;
    if (!open || !doc || !view) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || popupRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onWindowChange = () => setOpen(false);
    const onFullscreenChange = () => {
      // The old host and anchor no longer describe the visible fullscreen surface.
      setOpen(false);
      const trigger = buttonRef.current;
      const active = doc.activeElement;
      const resetFocus = !active || active === doc.body || active === doc.documentElement;
      if (
        trigger &&
        (!doc.fullscreenElement || doc.fullscreenElement.contains(trigger)) &&
        (resetFocus || rootRef.current?.contains(active) || popupRef.current?.contains(active))
      )
        trigger.focus({ preventScroll: true });
    };
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && popupRef.current?.contains(event.target)) return;
      const rect = buttonRef.current?.getBoundingClientRect();
      // A focus/scrollIntoView event can arrive after opening, even though its
      // scroll already happened. Close only if the actual anchor has moved.
      if (
        rect &&
        anchor.current &&
        Math.abs(rect.top - anchor.current.top) < 0.5 &&
        Math.abs(rect.left - anchor.current.left) < 0.5
      )
        return;
      setOpen(false);
    };
    view.addEventListener("pointerdown", onPointerDown);
    view.addEventListener("resize", onWindowChange);
    view.addEventListener("scroll", onScroll, true);
    doc.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      view.removeEventListener("pointerdown", onPointerDown);
      view.removeEventListener("resize", onWindowChange);
      view.removeEventListener("scroll", onScroll, true);
      doc.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open)
      popupRef.current
        ?.querySelector<HTMLElement>(`[data-option-index="${highlight}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [highlight, open]);

  const commit = (index: number) => {
    const option = options[index];
    setOpen(false);
    buttonRef.current?.focus();
    if (option && option.value !== value) {
      onChange(option.value);
    }
  };

  const show = () => {
    const trigger = buttonRef.current;
    if (disabled || !trigger) return;
    const doc = trigger.ownerDocument;
    const fullscreen = doc.fullscreenElement;
    // A body portal sits behind the browser's fullscreen top layer.
    setPopupHost(fullscreen?.contains(trigger) ? fullscreen : doc.body);
    // WebKit doesn't focus pointer-clicked buttons by default. Keep listbox
    // keys on its trigger instead of sending them into the underlying editor.
    buttonRef.current?.focus();
    search.current = { text: "", at: 0 };
    setHighlight(selectedIndex);
    setOpen(true);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (disabled || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if ((event.target as HTMLElement).closest(".td-select__action")) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && !open) {
      event.preventDefault();
      show();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        show();
        return;
      }
      if (options.length === 0) return;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setHighlight((index) => (index + delta + options.length) % options.length);
      return;
    }
    if (event.key === "Tab") {
      if (open && footerAction && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        popupRef.current?.querySelector<HTMLButtonElement>(".td-select__action")?.focus();
        return;
      }
      setOpen(false);
      return;
    }
    if (
      event.key.length === 1 &&
      event.key !== " " &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.nativeEvent.isComposing
    ) {
      const at = Date.now();
      const text =
        (at - search.current.at < 700 ? search.current.text : "") + event.key.toLocaleLowerCase();
      const found = options.findIndex((option) =>
        option.label.toLocaleLowerCase().startsWith(text),
      );
      if (found >= 0) {
        event.preventDefault();
        if (!open) show();
        setHighlight(found);
      }
      search.current = { text, at };
      return;
    }
    if (!open) return;
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setHighlight(event.key === "Home" ? 0 : options.length - 1);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      commit(highlight);
    }
  };

  return (
    <span
      className={cn("td-select", className)}
      ref={rootRef}
      onBlur={(event) => {
        const target = event.relatedTarget as Node | null;
        if (
          !target ||
          (!rootRef.current?.contains(target) && !popupRef.current?.contains(target))
        ) {
          const trigger = buttonRef.current;
          if (!target && trigger) {
            // Fullscreen can clear footer focus before dispatching fullscreenchange.
            const doc = trigger.ownerDocument;
            const fullscreen = doc.fullscreenElement;
            const host = fullscreen?.contains(trigger) ? fullscreen : doc.body;
            if (open && host !== popupHost) return;
          }
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        ref={buttonRef}
        id={id}
        disabled={disabled}
        aria-label={label}
        aria-describedby={descriptionId}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && options[highlight] ? `${listId}-${highlight}` : undefined}
        className={cn("td-input", "td-select__control", open && "is-open")}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        <span className="td-select__value">{current?.label ?? value}</span>
        <ChevronDown size={13} aria-hidden="true" className="td-select__chevron" />
      </button>
      {open && !disabled && popupHost
        ? createPortal(
            <div ref={popupRef} tabIndex={-1} className="td-select__popup" onKeyDown={onKeyDown}>
              <div id={listId} role="listbox" aria-label={label}>
                {options.map((option, index) => (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    id={`${listId}-${index}`}
                    data-option-index={index}
                    tabIndex={-1}
                    aria-selected={option.value === value}
                    className={cn("td-select__option", index === highlight && "is-highlight")}
                    // Opening or scrolling can put a row under a stationary mouse.
                    onMouseMove={() => setHighlight(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => commit(index)}
                  >
                    <span title={option.label}>{option.label}</span>
                    {option.value === value ? <Check size={12} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
              {footerAction ? (
                <button
                  type="button"
                  className="td-select__action"
                  onKeyDown={(event) => {
                    if (event.key === "Escape" || event.key === "ArrowUp") {
                      event.preventDefault();
                      event.stopPropagation();
                      if (event.key === "Escape") {
                        setOpen(false);
                        buttonRef.current?.focus();
                      } else {
                        setHighlight(options.length - 1);
                        buttonRef.current?.focus();
                      }
                    } else if (event.key === "Tab") {
                      event.preventDefault();
                      event.stopPropagation();
                      const trigger = buttonRef.current;
                      if (!trigger) return;
                      if (event.shiftKey) {
                        trigger.focus();
                      } else {
                        setOpen(false);
                        focusAfter(trigger);
                      }
                    }
                  }}
                  onClick={() => {
                    setOpen(false);
                    buttonRef.current?.focus();
                    footerAction.onSelect();
                  }}
                >
                  {footerAction.label}
                </button>
              ) : null}
            </div>,
            popupHost,
          )
        : null}
    </span>
  );
}
