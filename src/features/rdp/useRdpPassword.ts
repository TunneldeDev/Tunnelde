import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePanelViewController } from "@/lib/panels/state/viewState";
import { usePanelReadiness } from "@/lib/panels/state/usePanelReadiness";
import {
  isRdpPasswordReceipt,
  type RdpPasswordIdentity,
  type RdpPasswordTransport,
} from "./windowServices";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "@/lib/api/ipc";
import { isLoginDraft } from "./loginDraft";

/** Credentials stay outside read models, capsules and persisted layouts. */
export function useRdpPassword(
  transport: RdpPasswordTransport | undefined,
  fields: RdpPasswordIdentity,
) {
  const { hostId, host, port, username, domain } = fields;
  const identity = useMemo(
    () => ({ hostId, host, port, username, domain }),
    [hostId, host, port, username, domain],
  );
  const controller = usePanelViewController();
  const [restoration] = useState(() => {
    const value = controller?.read(
      "rdp.password",
      (value): value is unknown => value !== undefined,
    );
    return {
      required: value !== undefined || controller?.read("rdp.login", isLoginDraft) !== undefined,
      receipt: isRdpPasswordReceipt(value) ? value : undefined,
    };
  });
  const [password, updatePassword] = useState("");
  const [recovered, setRecovered] = useState(false);
  const [ready, setReady] = useState(!transport);
  const [error, setError] = useState<unknown>();
  const current = useRef(password);
  const currentIdentity = useRef(identity);
  const [initialIdentity] = useState(identity);
  const writePassword = useCallback(
    (value: string) => transport?.write(value, identity),
    [transport, identity],
  );
  const draftEpoch = useRef(0);
  const setPassword = useCallback((value: string) => {
    draftEpoch.current++;
    current.current = value;
    updatePassword(value);
  }, []);
  const clearPassword = useCallback(() => {
    setPassword("");
  }, [setPassword]);
  const securityEpoch = useRef(0);
  const [securityVersion, setSecurityVersion] = useState(0);
  useLayoutEffect(() => {
    current.current = password;
    if (currentIdentity.current !== identity) draftEpoch.current++;
    currentIdentity.current = identity;
    controller?.changed();
  }, [password, controller, identity]);
  usePanelReadiness("rdp.passwordReady", ready, error);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const subscription = listen("security-changed", () => {
      securityEpoch.current++;
      setSecurityVersion(securityEpoch.current);
      current.current = "";
      setPassword("");
      controller?.changed();
      if (transport?.isStaged()) {
        setReady(false);
        setError(new Error("panel.window.staleOwner"));
      }
    });
    void subscription.then(
      (stop) => {
        if (!alive) stop();
      },
      () => undefined,
    );
    return () => {
      alive = false;
      void subscription.then(
        (stop) => stop(),
        () => undefined,
      );
    };
  }, [controller, transport, setPassword]);
  useEffect(() => {
    if (!transport) return;
    let alive = true;
    const epoch = securityEpoch.current;
    const draft = draftEpoch.current;
    void transport
      .read(initialIdentity, restoration.receipt)
      .then((value) => {
        if (!alive) return;
        if (value !== null && typeof value !== "string") throw new Error("panel.window.staleOwner");
        const stale =
          restoration.required &&
          (!restoration.receipt || value === null || epoch !== securityEpoch.current);
        if (stale && transport.isStaged()) throw new Error("panel.window.staleOwner");
        // Only an authorized owned read can recover an old checkpoint. Suppress
        // initial vault hydration as well as the stale private secret.
        if (stale) setRecovered(true);
        if (epoch === securityEpoch.current && draft === draftEpoch.current)
          updatePassword(stale ? "" : (value ?? ""));
        setReady(true);
      })
      .catch((reason: unknown) => {
        if (alive) setError(reason);
      });
    return () => {
      alive = false;
    };
  }, [transport, restoration, initialIdentity]);
  useLayoutEffect(
    () =>
      controller?.register(
        "rdp.password",
        () => null,
        async (signal) => {
          signal.throwIfAborted();
          const epoch = securityEpoch.current;
          const draft = draftEpoch.current;
          const receipt = await transport?.write(current.current, currentIdentity.current);
          signal.throwIfAborted();
          if (epoch !== securityEpoch.current || draft !== draftEpoch.current)
            throw new Error("panel.viewState.changedDuringCapture");
          if (transport && !isRdpPasswordReceipt(receipt))
            throw new Error("panel.window.staleOwner");
          return receipt ?? null;
        },
      ),
    [controller, transport],
  );
  return {
    password,
    setPassword,
    clearPassword,
    writePassword,
    ready,
    recovered,
    error,
    securityEpoch,
    securityVersion,
  };
}
