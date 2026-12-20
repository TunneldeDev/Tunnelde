import { describe, expect, it, vi } from "vitest";
import { VncSocket } from "@/features/vnc/VncSocket";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture() {
  const api = {
    reserve: vi.fn().mockResolvedValue({ generation: 7 }),
    connect: vi.fn().mockResolvedValue(undefined),
    read: vi.fn().mockImplementation(() => new Promise<ArrayBuffer>(() => {})),
    write: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
  return { api, socket: new VncSocket("session", api) };
}

describe("noVNC native transport", () => {
  it("waits for the noVNC receiver and pulls one bounded response at a time", async () => {
    const { socket, api } = fixture();
    await socket.open({ host: "localhost", port: 5900 });
    expect(api.read).not.toHaveBeenCalled();
    const next = deferred<ArrayBuffer>();
    api.read.mockReturnValueOnce(next.promise).mockResolvedValueOnce(new ArrayBuffer(0));
    const receive = vi.fn();
    socket.onmessage = receive;
    expect(api.read).toHaveBeenCalledTimes(1);
    next.resolve(Uint8Array.from([82, 70, 66]).buffer);
    await vi.waitFor(() => expect(socket.readyState).toBe("closed"));
    expect(new Uint8Array(receive.mock.calls[0]![0].data)).toEqual(Uint8Array.from([82, 70, 66]));
    expect(api.close).toHaveBeenCalledWith("session", 7);
  });

  it("copies input buffers and preserves write order and the native chunk limit", async () => {
    const { socket, api } = fixture();
    await socket.open({ host: "localhost", port: 5900 });
    const first = deferred<void>();
    api.write.mockReturnValueOnce(first.promise);
    const bytes = Uint8Array.from([1, 2, 3]);
    socket.send(bytes);
    bytes.fill(9);
    socket.send(new Uint8Array(65537));
    await vi.waitFor(() => expect(api.write).toHaveBeenCalledTimes(1));
    expect(api.write.mock.calls[0]).toEqual(["session", 7, "AQID"]);
    first.resolve();
    await vi.waitFor(() => expect(api.write).toHaveBeenCalledTimes(3));
    expect(atob(api.write.mock.calls[1]![2]).length).toBe(65536);
    expect(atob(api.write.mock.calls[2]![2]).length).toBe(1);
    socket.close();
  });

  it("cancels a reserved connection before TCP setup finishes", async () => {
    const { socket, api } = fixture();
    const opened = deferred<void>();
    api.connect.mockReturnValueOnce(opened.promise);
    const ready = vi.fn();
    socket.onopen = ready;
    const opening = socket.open({ host: "localhost", port: 5900 });
    await vi.waitFor(() => expect(api.connect).toHaveBeenCalledOnce());
    socket.close();
    expect(api.close).toHaveBeenCalledWith("session", 7);
    opened.resolve();
    await opening;
    expect(api.close).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
    expect(socket.readyState).toBe("closed");
  });

  it("releases a late reservation without dialing after cancellation", async () => {
    const { socket, api } = fixture();
    const reserved = deferred<{ generation: number }>();
    api.reserve.mockReturnValueOnce(reserved.promise);
    const opening = socket.open({ host: "localhost", port: 5900 });
    socket.close();
    reserved.resolve({ generation: 8 });
    await opening;
    expect(api.close).toHaveBeenCalledWith("session", 8);
    expect(api.connect).not.toHaveBeenCalled();
  });

  it("never reopens a cancelled channel or creates duplicate native sessions", async () => {
    const { socket, api } = fixture();
    await socket.open({ host: "localhost", port: 5900 });
    await socket.open({ host: "localhost", port: 5900 });
    socket.close();
    await socket.open({ host: "localhost", port: 5900 });
    expect(api.reserve).toHaveBeenCalledOnce();
    expect(api.connect).toHaveBeenCalledOnce();
  });

  it("discards an outstanding read after closing and bounds queued writes", async () => {
    const { socket, api } = fixture();
    const incoming = deferred<ArrayBuffer>();
    api.read.mockReturnValueOnce(incoming.promise);
    const receive = vi.fn();
    socket.onmessage = receive;
    await socket.open({ host: "localhost", port: 5900 });
    const failed = vi.fn();
    socket.onerror = failed;
    socket.send(new Uint8Array(4 * 1024 * 1024 + 1));
    expect(failed).toHaveBeenCalledOnce();
    incoming.resolve(Uint8Array.from([7]).buffer);
    await Promise.resolve();
    expect(receive).not.toHaveBeenCalled();
    expect(api.write).not.toHaveBeenCalled();
    expect(api.read).toHaveBeenCalledOnce();
  });
});
