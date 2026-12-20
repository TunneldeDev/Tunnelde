import { validHost, validPort } from "@/features/connect/methods/validation";

export interface LoginDraft {
  host: string;
  port: string;
  username: string;
  domain: string;
}

export const isLoginDraft = (value: unknown): value is LoginDraft =>
  !!value &&
  typeof value === "object" &&
  Object.keys(value).length === 4 &&
  ["host", "port", "username", "domain"].every(
    (key) => typeof (value as Record<string, unknown>)[key] === "string",
  );

export const isValidLoginDraft = (value: unknown): value is LoginDraft =>
  isLoginDraft(value) &&
  validHost(value.host) &&
  validPort(value.port) &&
  value.username.length <= 512 &&
  value.domain.length <= 255;
