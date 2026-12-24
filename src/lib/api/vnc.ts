import { diagnosticInvoke } from "./diagnosticInvoke";

export interface VncTarget {
  host: string;
  port: number;
  hostId?: string;
  username?: string;
}

export const vncApi = {
  reserve: (sessionId: string) =>
    diagnosticInvoke<{ generation: number }>("vnc_reserve", { sessionId }),
  connect: (sessionId: string, generation: number, target: VncTarget) =>
    diagnosticInvoke<void>("vnc_connect", { sessionId, generation, ...target }),
  read: (sessionId: string, generation: number) =>
    diagnosticInvoke<ArrayBuffer | number[]>("vnc_read", { sessionId, generation }),
  write: (sessionId: string, generation: number, data: string) =>
    diagnosticInvoke<void>("vnc_write", { sessionId, generation, data }),
  close: (sessionId: string, generation: number) =>
    diagnosticInvoke<void>("vnc_close", { sessionId, generation }),
};
