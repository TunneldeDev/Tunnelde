import { validHost, validPort } from "@/features/connect/methods/validation";

export interface LoginDraft {
  host: string;
  port: string;
  username: string;
  domain: string;
}

export function endpointError(host: string, port: string) {
  if (!validHost(host)) return "connectionMethods.invalidHost";
  if (!validPort(port)) return "connectionMethods.invalidPort";
  return null;
}

const limits = { host: 253, port: 5, username: 512, domain: 255 } as const;

/** Preserve bounded in-progress text. Probe/connect own endpoint validation. */
export const isLoginDraft = (value: unknown): value is LoginDraft => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 4
  )
    return false;
  const fields = value as Record<string, unknown>;
  return Object.entries(limits).every(([key, limit]) => {
    const field = fields[key];
    return typeof field === "string" && field.length <= limit;
  });
};
