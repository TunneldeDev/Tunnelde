import { diagnosticInvoke as invoke } from "@/lib/api/diagnosticInvoke";

/** Private main-window read, scoped to an existing authenticated terminal. */
export function shellSuggestionHistory(sessionId: string) {
  return invoke<string[]>("ssh_suggestion_history", { sessionId });
}
