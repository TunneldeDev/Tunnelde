import { vncApi, type VncTarget } from "@/lib/api/vnc";
import { bytesToBase64 } from "@/lib/text/base64";

const CHUNK = 64 * 1024;
const MAX_PENDING = 4 * 1024 * 1024;

/** noVNC's documented raw-channel interface over the private native transport.
 * Reads pull one bounded binary chunk at a time. Writes retain their order. */
export class VncSocket {
  binaryType = "arraybuffer";
  protocol = "";
  readyState: "connecting" | "open" | "closed" = "connecting";
  onopen: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private receiver: ((event: MessageEvent<ArrayBuffer>) => void) | null = null;
  private generation: number | null = null;
  private pending = 0;
  private writing: Promise<void> = Promise.resolve();
  private reading = false;
  private opening = false;

  constructor(
    private sessionId: string,
    private api = vncApi,
  ) {}

  get onmessage() {
    return this.receiver;
  }
  set onmessage(receive: ((event: MessageEvent<ArrayBuffer>) => void) | null) {
    this.receiver = receive;
    void this.read();
  }

  async open(target: VncTarget) {
    if (this.opening || this.readyState !== "connecting") return;
    this.opening = true;
    try {
      const { generation } = await this.api.reserve(this.sessionId);
      this.generation = generation;
      if (this.readyState !== "connecting") {
        await this.api.close(this.sessionId, generation);
        return;
      }
      await this.api.connect(this.sessionId, generation, target);
      if (this.readyState !== "connecting") return;
      this.readyState = "open";
      this.onopen?.(new Event("open"));
      void this.read();
    } catch {
      this.fail();
    }
  }

  private async read() {
    if (this.reading || !this.receiver || this.readyState !== "open" || this.generation === null)
      return;
    this.reading = true;
    try {
      while (this.readyState === "open" && this.receiver) {
        const data = await this.api.read(this.sessionId, this.generation);
        if (this.readyState !== "open") break;
        const bytes = new Uint8Array(data);
        if (!bytes.length) {
          this.close();
          break;
        }
        this.receiver?.(new MessageEvent("message", { data: bytes.buffer }));
      }
    } catch {
      this.fail();
    } finally {
      this.reading = false;
    }
  }

  send(data: ArrayBuffer | ArrayBufferView) {
    if (this.readyState !== "open" || this.generation === null) return;
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
      : new Uint8Array(data).slice();
    if (this.pending + bytes.length > MAX_PENDING) {
      this.fail();
      return;
    }
    this.pending += bytes.length;
    const generation = this.generation;
    this.writing = this.writing
      .then(async () => {
        try {
          for (
            let offset = 0;
            offset < bytes.length && this.readyState === "open";
            offset += CHUNK
          ) {
            await this.api.write(
              this.sessionId,
              generation,
              bytesToBase64(bytes.subarray(offset, offset + CHUNK)),
            );
          }
        } finally {
          this.pending -= bytes.length;
        }
      })
      .catch(() => {
        this.fail();
      });
  }

  private fail() {
    if (this.readyState === "closed") return;
    this.onerror?.(new Event("error"));
    this.finish(false);
  }

  close() {
    this.finish(true);
  }

  private finish(clean: boolean) {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    if (this.generation !== null)
      void this.api.close(this.sessionId, this.generation).catch(() => {});
    this.onclose?.(new CloseEvent("close", { code: clean ? 1000 : 1006, wasClean: clean }));
  }
}
