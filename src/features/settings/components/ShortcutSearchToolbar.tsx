import { useRef, useState } from "react";
import { SearchToolbar, type SearchToolbarProps } from "@/components/ui/layout/SearchToolbar";

/** Keep native IME preedit visible, but never feed it into the search or window bridge. */
export function ShortcutSearchToolbar({ value, onChange, ...props }: SearchToolbarProps) {
  const [preedit, setPreedit] = useState<string | null>(null);
  const composition = useRef<{ value: string; start: number; end: number } | null>(null);
  return (
    <SearchToolbar
      {...props}
      value={preedit ?? value}
      onChange={(next) => {
        if (composition.current) setPreedit(next);
        else onChange(next);
      }}
      onCompositionStart={({ currentTarget: input }) => {
        composition.current = {
          value: input.value,
          start: input.selectionStart ?? input.value.length,
          end: input.selectionEnd ?? input.value.length,
        };
        setPreedit(input.value);
      }}
      onCompositionEnd={({ currentTarget: input, data }) => {
        const original = composition.current;
        if (!original) return;
        // WebKit can dispatch the final input after compositionend. Let the
        // native edit finish before replacing the controlled value or searching.
        queueMicrotask(() => {
          if (!input.isConnected || composition.current !== original) return;
          composition.current = null;
          setPreedit(null);
          // Empty data means cancellation; discard any remaining preedit text.
          if (data)
            onChange(
              original.value.slice(0, original.start) + data + original.value.slice(original.end),
            );
        });
      }}
    />
  );
}
