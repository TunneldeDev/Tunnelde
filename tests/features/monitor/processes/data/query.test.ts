import { describe, expect, it, vi } from "vitest";
import { queryProcesses } from "@/features/monitor/processes/data/query";
import type { RemoteProcess } from "@/lib/api/types";

const row = (pid: number, name: string, userName?: string): RemoteProcess => ({
  pid,
  name,
  userName,
  cpu: 0,
  memory: 0,
  rss: 0,
});

describe("process text sorting", () => {
  it("finds TCP and UDP port owners without treating unknown listeners as port zero", () => {
    const items: RemoteProcess[] = [
      { ...row(2, "web"), listeners: [{ protocol: "tcp", address: "::", port: 8080 }] },
      { ...row(3, "dns"), listeners: [{ protocol: "udp", address: "127.0.0.1", port: 53 }] },
      row(4, "unknown"),
    ];
    const sort = { key: "pid", descending: false } as const;
    expect(queryProcesses(items, "@port:8080 @protocol:tcp", sort).map((p) => p.pid)).toEqual([2]);
    expect(queryProcesses(items, "@port:53 @protocol:udp", sort).map((p) => p.pid)).toEqual([3]);
    expect(queryProcesses(items, "127.0.0.1", sort).map((p) => p.pid)).toEqual([3]);
    expect(queryProcesses(items, "@port:0", sort)).toEqual([]);
  });

  it("finds a listening port while the user has entered only its prefix", () => {
    const items: RemoteProcess[] = [
      { ...row(2, "web"), listeners: [{ protocol: "tcp", address: "::", port: 11011 }] },
      { ...row(3, "other"), listeners: [{ protocol: "tcp", address: "::", port: 8080 }] },
    ];
    expect(
      queryProcesses(items, "@port:11", { key: "pid", descending: false }).map((p) => p.pid),
    ).toEqual([2]);
  });

  it.each(["name", "userName"] as const)("bounds locale setup for a full %s sort", (key) => {
    const items = Array.from({ length: 1000 }, (_, i) => {
      const id = (i * 137) % 1000;
      return row(id + 2, `worker-${id}`, `user-${id}`);
    });
    // Count both explicit and implicit collation setup, not wall time on a shared runner.
    const collator = vi.spyOn(Intl, "Collator");
    const oneOff = vi.spyOn(String.prototype, "localeCompare");
    try {
      const sorted = queryProcesses(items, "", { key, descending: false }, "en-US");
      const setups = collator.mock.calls.length + oneOff.mock.calls.length;
      expect(sorted.map((item) => item.pid)).toEqual(Array.from({ length: 1000 }, (_, i) => i + 2));
      expect(setups).toBeLessThanOrEqual(1);
    } finally {
      oneOff.mockRestore();
      collator.mockRestore();
    }
  });

  it("uses the current language and breaks equal names by ascending PID", () => {
    const items = [row(8, "ä"), row(4, "z"), row(3, "ä")];
    const sort = { key: "name", descending: true } as const;
    expect(queryProcesses(items, "", sort, "de").map((item) => item.pid)).toEqual([4, 3, 8]);
    expect(queryProcesses(items, "", sort, "sv").map((item) => item.pid)).toEqual([3, 8, 4]);
  });

  it("keeps missing users last and breaks ties by PID after filtering", () => {
    const items = [
      row(2, "worker"),
      row(9, "worker", "user2"),
      row(6, "worker", "user10"),
      row(4, "worker", "user2"),
      row(3, "other", "user20"),
    ];
    const sorted = queryProcesses(items, "@name:worker", { key: "userName", descending: true });
    expect(sorted.map((item) => item.pid)).toEqual([6, 4, 9, 2]);
  });
});
