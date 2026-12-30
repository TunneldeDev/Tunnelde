export const TERMINAL_ALIAS_LIMIT = 64;

// Keep the native command and the input on the same UTF-16 budget. A blank
// value restores the default. Labels must stay on one line in mixed scripts.
export function validTerminalAlias(value: string) {
  return (
    typeof value === "string" &&
    value.length <= TERMINAL_ALIAS_LIMIT &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value)
  );
}

export function terminalTabTitle(title: string, alias?: string) {
  return alias ? `${alias} · ${title}` : title;
}
