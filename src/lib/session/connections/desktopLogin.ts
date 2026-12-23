import type { Host } from "@/lib/api/types";
import type { RdpConnectionTarget } from "@/lib/api/rdp";
import type { DesktopHostOptions } from "@/lib/api/desktopHosts";
import { useSecurity } from "@/features/security/api";
import { endpointError, type LoginDraft } from "@/features/rdp/loginDraft";

interface DesktopLogin {
  draft: LoginDraft;
  password: string;
  reuseSaved: boolean;
  remember: boolean;
  options: DesktopHostOptions;
}

// Only the focused Host preview participates in a Connect command. Projection
// refreshes retain the revision, deletion and recreation rotate it.
let active: { revision: string; login: DesktopLogin } | undefined;
export function bindDesktopLogin(revision: string, login: DesktopLogin) {
  const entry = { revision, login };
  active = entry;
  return () => {
    if (active === entry) active = undefined;
  };
}

// Keep the submitted password outside workspace state, panel actions and view
// captures. The receiving view consumes it once, after its private channel is ready.
function submit({ password, reuseSaved, remember, draft, options }: DesktopLogin) {
  const generation = useSecurity.getState().status?.generation;
  const clear = () => {
    password = "";
    stop();
    clearTimeout(timeout);
  };
  const timeout = setTimeout(clear, 15000);
  const stop = useSecurity.subscribe(({ status }) => {
    if (status?.locked || generation !== status?.generation) clear();
  });
  return {
    remember,
    reuseSaved,
    options: { ...options, domain: draft.domain },
    takePassword() {
      const value = password;
      clear();
      return value;
    },
  };
}
const submissions = new WeakMap<RdpConnectionTarget, ReturnType<typeof submit>>();

export function desktopDestination(host: Host, revision?: string) {
  const form = active && active.revision === revision ? active.login : undefined;
  const address = form?.draft.host ?? host.host;
  const port = form?.draft.port ?? String(host.port);
  const username = form?.draft.username ?? host.username;
  const error = endpointError(address, port);
  if (form && error) throw new Error(error);
  const saved =
    !host.source &&
    address === host.host &&
    Number(port) === host.port &&
    username === host.username;
  const target = {
    host: address.trim(),
    port: Number(port),
    username,
    ...(saved ? { hostId: host.id } : {}),
  };
  if (form) submissions.set(target, submit(form));
  return target;
}

export function desktopSubmission(target: RdpConnectionTarget) {
  return submissions.get(target);
}

// Always project the public fields, including for calls from outside Host details.
export function desktopTabTarget(target: RdpConnectionTarget) {
  const endpoint = {
    host: target.host,
    port: target.port,
    username: target.username,
    hostId: target.hostId,
  };
  const pending = submissions.get(target);
  if (pending) {
    submissions.delete(target);
    submissions.set(endpoint, pending);
  }
  return endpoint;
}
