import { ConfirmDialog } from "@/components/ui/overlay/ConfirmDialog";
import { ConnectDialog } from "@/features/connect/ConnectDialog";
import { createReviewedConnection, type ConnectionReview } from "@/lib/api/connections/review";
import { presentError, translateError } from "@/lib/api/errors";
import type { Host, SshConnectRequest, SshSession } from "@/lib/api/types";
import { usePanelWindows } from "@/store/workspace/panelWindows";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ForwardingReadData } from "../data/readModel";
import { proxyApi } from "../data/proxy";
import { sidebarProxyStore, type SidebarProxy } from "../data/sidebarProxies";
import type { ForwardInfo, RevisionedRule } from "../model/contract";
import { useForwardingActions } from "./actionScope";
import { forwardingNeedsConnectionPrompt } from "./startEligibility";
import { indexSidebarForwarding, type SidebarForwardingHostStatus } from "./sidebarForwardingData";
import { useForwardingCaptureGuard } from "./useForwardingCaptureGuard";

export type { SidebarForwardingHostStatus };

type Operation = "start" | "stop";
type RuleTarget = Pick<RevisionedRule, "id" | "hostId" | "name" | "revision">;
type StopTarget = RuleTarget & { runtimeId: string };
type Batch = {
  operation: Operation;
  lifetime: AbortController;
  dispatched: boolean;
  failures: SidebarForwardingFailure[];
};

export interface SidebarForwardingFailure {
  operation: Operation;
  hostId?: string;
  ruleId?: string;
  ruleName?: string;
  message: string;
}

function captureRule({ id, hostId, name, revision }: ForwardInfo): RuleTarget {
  return { id, hostId, name, revision };
}

/** One main-document batch owns the sidebar's confirmations and SSH prompt. */
export function useSidebarForwarding(
  hosts: readonly Host[],
  rules: readonly ForwardInfo[],
  sessions: ForwardingReadData["sessions"],
  proxies?: readonly SidebarProxy[],
) {
  const { t } = useTranslation();
  const actions = useForwardingActions();
  const index = useMemo(
    () => indexSidebarForwarding(hosts, rules, sessions, proxies),
    [hosts, rules, sessions, proxies],
  );
  const current = useRef(index);
  useLayoutEffect(() => {
    current.current = index;
  }, [index]);

  const mounted = useRef(false);
  const active = useRef<Batch | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [failures, setFailures] = useState<readonly SidebarForwardingFailure[]>([]);
  useForwardingCaptureGuard("sidebar-forwarding-batch", () => active.current !== null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.lifetime.abort();
      active.current = null;
    };
  }, []);

  const owns = (batch: Batch) => mounted.current && active.current === batch;
  const canDispatch = (batch: Batch) =>
    owns(batch) && usePanelWindows.getState().windowId === "main";
  const begin = (operation: Operation): Batch | null => {
    if (!mounted.current || active.current || usePanelWindows.getState().windowId !== "main")
      return null;
    const batch: Batch = {
      operation,
      lifetime: new AbortController(),
      dispatched: false,
      failures: [],
    };
    active.current = batch;
    setFailures([]);
    setBusy(true);
    return batch;
  };
  const fail = (batch: Batch, cause: unknown, target?: RuleTarget) => {
    if (!owns(batch)) return;
    batch.failures.push({
      operation: batch.operation,
      ...(target && { hostId: target.hostId, ruleId: target.id, ruleName: target.name }),
      message: presentError(cause, { domain: "forwarding", operation: batch.operation }),
    });
  };
  const finish = (batch: Batch) => {
    if (!owns(batch)) return;
    if (batch.dispatched && canDispatch(batch)) {
      try {
        actions.refresh();
      } catch (cause) {
        fail(batch, cause);
      }
    }
    active.current = null;
    setDialog(null);
    setFailures(batch.failures);
    setBusy(false);
  };

  const currentStartRule = (batch: Batch, target: RuleTarget) => {
    if (!canDispatch(batch)) return;
    const entry = current.current.rules.get(target.id);
    if (
      !entry ||
      !current.current.hosts.has(target.hostId) ||
      entry.rule.hostId !== target.hostId ||
      entry.rule.revision !== target.revision
    ) {
      fail(batch, new Error("forward.changed"), target);
      return;
    }
    if (entry.startable) return entry.rule;
  };
  const startRule = (
    batch: Batch,
    rule: RevisionedRule,
    review: ConnectionReview,
    request?: SshConnectRequest,
  ) => {
    batch.dispatched = true;
    return actions.start(rule, undefined, request, review);
  };

  const connectHost = (batch: Batch, host: Host, targets: readonly RuleTarget[], cause: unknown) =>
    new Promise<boolean>((resolve) => {
      const signal = batch.lifetime.signal;
      let closed = false;
      let submitting = false;
      let connected = false;
      let startedAny = false;
      let next = 0;
      const complete = (resume: boolean) => {
        if (closed) return;
        closed = true;
        signal.removeEventListener("abort", abort);
        if (owns(batch) && !signal.aborted) setDialog(null);
        resolve(resume);
      };
      const abort = () => complete(false);
      signal.addEventListener("abort", abort, { once: true });
      setDialog(
        <ConnectDialog
          key={host.id}
          host={host}
          after="background"
          purpose="forwarding"
          initialError={translateError(cause)}
          connectSession={async (request, review) => {
            if (closed || submitting || startedAny || !canDispatch(batch))
              throw new Error("forward.startCancelled");
            if (!review || request.hostId !== host.id || review.hostId !== host.id)
              throw new Error("ssh.connectionChanged");
            submitting = true;
            try {
              let session: SshSession | undefined;
              let lastError: unknown = new Error("forward.changed");
              while (next < targets.length && canDispatch(batch) && !closed) {
                const target = targets[next]!;
                const rule = currentStartRule(batch, target);
                if (rule) {
                  try {
                    const started = await startRule(batch, rule, review, request);
                    session ??= started;
                  } catch (error) {
                    if (!session && forwardingNeedsConnectionPrompt(error)) throw error;
                    fail(batch, error, target);
                    lastError = error;
                  }
                }
                next++;
              }
              if (session) {
                startedAny = true;
                return session;
              }
              // There is no successful session to return to the prompt.
              // The remaining hosts can still run after ordinary rule failures.
              complete(true);
              throw lastError;
            } finally {
              submitting = false;
            }
          }}
          onConnected={() => {
            connected = true;
          }}
          onClose={() => {
            if (!submitting) complete(connected);
          }}
        />,
      );
    });

  const start = (hostIds: readonly string[]) => {
    if (active.current || !mounted.current) return;
    const data = current.current;
    const selected = [];
    for (const id of new Set(hostIds)) {
      const host = data.hosts.get(id);
      if (!host) continue;
      const targets = (data.byHost.get(id) ?? [])
        .filter(({ startable }) => startable)
        .map(({ rule }) => captureRule(rule));
      if (targets.length) selected.push({ host: structuredClone(host), targets });
    }
    if (!selected.length) return;
    const batch = begin("start");
    if (!batch) return;

    void (async () => {
      try {
        for (const { host, targets } of selected) {
          if (!canDispatch(batch)) break;
          let review: ConnectionReview | undefined;
          for (let i = 0; i < targets.length && canDispatch(batch); i++) {
            const target = targets[i]!;
            const rule = currentStartRule(batch, target);
            if (!rule) continue;
            try {
              review ??= await createReviewedConnection(host).review();
            } catch (cause) {
              for (const remaining of targets.slice(i)) fail(batch, cause, remaining);
              break;
            }
            const eligible = currentStartRule(batch, target);
            if (!eligible) continue;
            try {
              await startRule(batch, eligible, review);
            } catch (cause) {
              if (!canDispatch(batch)) break;
              if (forwardingNeedsConnectionPrompt(cause)) {
                if (!(await connectHost(batch, host, targets.slice(i), cause))) return;
                break;
              }
              fail(batch, cause, target);
            }
          }
        }
      } finally {
        finish(batch);
      }
    })();
  };

  const confirmStop = (batch: Batch, title: string, body: string, run: () => Promise<void>) => {
    let confirmed = false;
    setDialog(
      <ConfirmDialog
        title={title}
        body={body}
        confirmLabel={t("forward.stop")}
        danger
        focusCancel
        onClose={() => {
          if (!confirmed) finish(batch);
        }}
        onConfirm={async () => {
          if (confirmed || !canDispatch(batch)) return;
          confirmed = true;
          try {
            await run();
          } finally {
            finish(batch);
          }
        }}
      />,
    );
  };

  const stop = (hostIds: readonly string[]) => {
    if (active.current || !mounted.current) return;
    const targets: StopTarget[] = [];
    for (const id of new Set(hostIds)) {
      for (const { rule, stoppable } of current.current.byHost.get(id) ?? []) {
        if (stoppable && rule.runtimeId)
          targets.push({ ...captureRule(rule), runtimeId: rule.runtimeId });
      }
    }
    if (!targets.length) return;
    const batch = begin("stop");
    if (!batch) return;
    confirmStop(
      batch,
      t("forward.sidebarStopTitle"),
      t("forward.sidebarStopBody", { count: targets.length }),
      async () => {
        for (const target of targets) {
          if (!canDispatch(batch)) break;
          const entry = current.current.rules.get(target.id);
          if (
            !entry ||
            entry.rule.hostId !== target.hostId ||
            entry.rule.revision !== target.revision ||
            entry.rule.runtimeId !== target.runtimeId
          ) {
            fail(batch, new Error("forward.changed"), target);
            continue;
          }
          if (!entry.stoppable) continue;
          try {
            batch.dispatched = true;
            await actions.stop(target);
          } catch (cause) {
            fail(batch, cause, target);
          }
        }
      },
    );
  };

  const runProxies = (hostIds: readonly string[], operation: Operation) => {
    const targets = [...new Set(hostIds)].flatMap((id) =>
      (current.current.proxiesByHost.get(id) ?? []).filter((group) =>
        operation === "start" ? !group.sessionId : !!group.sessionId,
      ),
    );
    if (!targets.length) return;
    const batch = begin(operation);
    if (!batch) return;
    const run = async () => {
      for (const target of targets) {
        if (!canDispatch(batch)) break;
        const group = current.current.proxyById.get(target.id);
        if (
          !group ||
          group.hostId !== target.hostId ||
          group.revision !== target.revision ||
          group.sessionId !== target.sessionId
        ) {
          fail(batch, new Error("proxy.changed"), target);
          continue;
        }
        try {
          if (operation === "start") await proxyApi.start(target.id, target.revision);
          else await proxyApi.stop(target.id, target.revision, target.sessionId);
        } catch (cause) {
          fail(batch, cause, target);
        }
      }
      if (canDispatch(batch)) sidebarProxyStore.refresh();
    };
    if (operation === "stop") {
      const names = targets.map((group) =>
        [current.current.hosts.get(group.hostId)?.name, group.name].join(" · "),
      );
      confirmStop(batch, t("proxy.stop"), names.join("\n"), run);
    } else {
      void run().finally(() => finish(batch));
    }
  };

  return {
    start,
    stop,
    runProxies,
    proxiesByHost: index.proxiesByHost,
    busy,
    dialog,
    statusByHostId: index.statusByHostId,
    failures,
    dismissFailures: () => setFailures([]),
  };
}
