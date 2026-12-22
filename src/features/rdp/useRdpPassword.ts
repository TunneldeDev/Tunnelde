import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePanelViewController } from "@/lib/panels/state/viewState";
import { usePanelReadiness } from "@/lib/panels/state/usePanelReadiness";
import type { RdpPasswordTransport } from "./windowServices";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "@/lib/api/ipc";

/** Credentials stay outside read models, capsules and persisted layouts. */
export function useRdpPassword(transport?: RdpPasswordTransport) {
  const controller = usePanelViewController();
  const [password, setPassword] = useState("");
  const [ready, setReady] = useState(!transport);
  const [error, setError] = useState<unknown>();
  const current = useRef(password);
  const securityEpoch = useRef(0);
  const [securityVersion, setSecurityVersion] = useState(0);
  useLayoutEffect(() => {
    current.current = password;
  }, [password]);
  usePanelReadiness("rdp.passwordReady", ready, error);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const subscription = listen("security-changed", () => {
      securityEpoch.current++;
      setSecurityVersion(securityEpoch.current);
      current.current = "";
      setPassword("");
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
  }, []);
  useEffect(() => {
    if (!transport) return;
    let alive = true;
    const epoch = securityEpoch.current;
    void transport.read().then(
      (value) => {
        if (alive) {
          if (epoch === securityEpoch.current) setPassword(value);
          setReady(true);
        }
      },
      (reason) => {
        if (alive) {
          setError(reason);
          setReady(true);
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [transport]);
  useLayoutEffect(
    () =>
      controller?.register(
        "rdp.password",
        () => null,
        async (signal) => {
          signal.throwIfAborted();
          await transport?.write(current.current);
          signal.throwIfAborted();
          return null;
        },
      ),
    [controller, transport],
  );
  return { password, setPassword, ready, error, securityEpoch, securityVersion };
}
