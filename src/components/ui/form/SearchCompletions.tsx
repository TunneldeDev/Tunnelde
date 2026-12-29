import { useLayoutEffect, useRef, type RefObject } from "react";

const EDGE = 8;
const GAP = 5;

function revealSelection(list: HTMLElement | null) {
  list
    ?.querySelector<HTMLElement>('[aria-selected="true"]')
    ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

/** Render outside scrolling panels and clipped dialogs, keeping focus in the input. */
export function SearchCompletions({
  id,
  input,
  options,
  highlighted,
  onChoose,
}: {
  id: string;
  input: RefObject<HTMLInputElement | null>;
  options: { key: string; syntax: string; label: string }[];
  highlighted: number;
  onChoose: (syntax: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const field = input.current;
    const popup = list.current;
    if (!field || !popup) return;
    const control = field.closest(".td-search") ?? field;
    const position = () => {
      const anchor = control.getBoundingClientRect();
      const above = anchor.top - GAP - EDGE;
      const below = window.innerHeight - anchor.bottom - GAP - EDGE;
      const flip = above > below && popup.scrollHeight > below;
      const left = Math.min(anchor.left, window.innerWidth - popup.offsetWidth - EDGE);
      popup.style.left = `${Math.max(EDGE, left)}px`;
      popup.style.top = flip ? "auto" : `${anchor.bottom + GAP}px`;
      popup.style.bottom = flip ? `${window.innerHeight - anchor.top + GAP}px` : "auto";
      popup.style.setProperty("--td-search-space", `${Math.max(0, flip ? above : below)}px`);
    };
    const onScroll = (event: Event) => {
      if (event.target !== popup && event.target !== field) position();
    };
    const resize = () => {
      position();
      revealSelection(popup);
    };
    position();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(control);
    observer?.observe(popup);
    window.addEventListener("resize", resize);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [input]);

  useLayoutEffect(() => {
    revealSelection(list.current);
  }, [highlighted, options.length]);

  return (
    <div className="td-search__completions" id={id} ref={list} role="listbox">
      {options.map((option, index) => (
        <button
          type="button"
          role="option"
          tabIndex={-1}
          id={`${id}-${index}`}
          aria-selected={index === highlighted}
          className={index === highlighted ? "is-active" : undefined}
          key={option.key}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChoose(option.syntax)}
        >
          <span className="td-search__completion-syntax">{option.syntax.trim()}</span>
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
