import { beforeEach, vi } from "vitest";
const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@/lib/api/ipc", () => ({ isTauri: () => true, api: { sshDisconnect: async () => {} } }));
vi.mock("@/features/connect/ConnectDialog", () => ({
  ConnectDialog: ({
    onConnected,
    onClose,
    connectSession,
  }: {
    onConnected: (session: unknown) => void;
    onClose: () => void;
    connectSession: (request: unknown, review?: unknown) => Promise<unknown>;
  }) => {
    const [error, setError] = useState<string | null>(null);
    return (
      <>
        <button
          onClick={() => {
            void connectSession(
              { hostId: "host", password: "test-password" },
              { hostId: "host", revision: "review" },
            )
              .then((session) => {
                onConnected(session);
                onClose();
              })
              .catch((cause) => setError(translateError(cause)));
          }}
        >
          Connect forwarding
        </button>
        {error && <p role="alert">{error}</p>}
      </>
    );
  },
}));
import { useState } from "react";
import { translateError } from "@/lib/api/errors";
import "@/i18n/i18n";

import type { ForwardInfo } from "@/features/forwarding/model/contract";

import type { Host } from "@/lib/api/types";
import { useSsh } from "@/store/session/ssh";
import { useDialogs } from "@/store/ui/dialogs";

const copyMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session/clipboard", () => ({ copyText: copyMock }));
const host = { id: "host", name: "server" } as Host;
const rowsState: { value: ForwardInfo[] } = { value: [] };
beforeEach(() => {
  rowsState.value = [];
  copyMock.mockReset();
  invokeMock.mockReset().mockImplementation(async (command, args) => {
    if (command === "forwarding_list") return rowsState.value;
    if (command === "forwarding_groups_list") return [];
    if (command === "proxy_groups_list" || command === "proxy_runtime_list") return [];
    if (command === "forwarding_save") {
      if (
        args.expectedRevision &&
        rowsState.value.find((row) => row.id === args.rule.id)?.revision !== args.expectedRevision
      )
        throw { code: "validation", message: "forward.changed" };
      rowsState.value = [
        {
          ...args.rule,
          groupId: args.groupId ?? null,
          id: "rule",
          active: false,
          sessionId: null,
          revision: crypto.randomUUID(),
        },
      ];
      return rowsState.value[0];
    }
    if (command === "forwarding_start_managed") {
      if (
        args.expectedRevision &&
        rowsState.value.find((row) => row.id === args.id)?.revision !== args.expectedRevision
      )
        throw { code: "validation", message: "forward.changed" };
      if (
        !args.request &&
        !useSsh.getState().sessions.some((session) => session.purpose === "forwarding")
      )
        throw { code: "ssh", message: "ssh.passwordRequired" };
      const rule = rowsState.value.find((row) => row.id === args.id)!;
      const sessionId = `managed-${rule.groupId ?? rule.id}`;
      rowsState.value = rowsState.value.map((r) =>
        r.id === args.id ? { ...r, active: true, sessionId, runtimeId: "runtime" } : r,
      );
      return {
        id: sessionId,
        hostId: "host",
        title: "server",
        address: "server:22",
        cols: 80,
        rows: 24,
        connectedAt: 0,
        purpose: "forwarding",
      };
    }
    if (command === "forwarding_stop") {
      rowsState.value = rowsState.value.map((r) => ({
        ...r,
        active: false,
        sessionId: null,
        runtimeId: null,
      }));
    }
    if (command === "forwarding_remove") {
      if (
        args.expectedRevision &&
        rowsState.value.find((row) => row.id === args.id)?.revision !== args.expectedRevision
      )
        throw { code: "validation", message: "forward.changed" };
      rowsState.value = rowsState.value.filter((row) => row.id !== args.id);
    }
  });
  useSsh.setState({ sessions: [] });
  useDialogs.setState({ confirm: vi.fn(), openConnect: vi.fn() });
});

const connect = () =>
  useSsh.setState({
    sessions: [
      {
        id: "current",
        hostId: "host",
        title: "server",
        address: "server:22",
        cols: 80,
        rows: 24,
        connectedAt: 0,
        purpose: "forwarding",
      },
    ],
  });

const savedRule = () => ({
  id: "rule",
  hostId: "host",
  name: "Database",
  mode: "local" as const,
  bindHost: "127.0.0.1",
  bindPort: 15432,
  targetHost: "127.0.0.1",
  targetPort: 5432,
  active: false,
  sessionId: null,
  revision: "original-version",
});

function forwardingRuleWithoutAutomation() {
  const { active: _active, sessionId: _session, revision: _revision, ...rule } = savedRule();
  return rule;
}

export {
  connect,
  copyMock,
  forwardingRuleWithoutAutomation,
  host,
  invokeMock,
  rowsState,
  savedRule,
};
