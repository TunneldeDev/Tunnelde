import { Asterisk, Code2, Sparkles, Terminal } from "lucide-react";

export function chatPresentation(primaryProtocol: string | null | undefined) {
  const presentation =
    primaryProtocol === "claude-code"
      ? "claude"
      : primaryProtocol === "codex"
        ? "codex"
        : primaryProtocol === "pi"
          ? "pi"
          : "copilot";
  const BrandIcon =
    presentation === "claude"
      ? Asterisk
      : presentation === "codex"
        ? Code2
        : presentation === "pi"
          ? Terminal
          : Sparkles;
  return { presentation, BrandIcon };
}
