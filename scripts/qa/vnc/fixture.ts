/** An unencrypted RFB 3.8 fixture for framebuffer, input and rejected login. */
export class RfbFixture {
  private queue: number[][] = [];
  private waiting: ((bytes: number[]) => void) | null = null;
  private bytes: number[] = [];
  private phase = 0;
  private painted = false;
  keys: number[][] = [];
  pointers: number[][] = [];
  closed = false;

  constructor(
    private rejectCredentials = false,
    private requireTarget = false,
  ) {
    this.deliver([...new TextEncoder().encode("RFB 003.008\n")]);
  }

  private deliver(bytes: number[]) {
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve(bytes);
    } else this.queue.push(bytes);
  }

  read(): Promise<number[]> {
    const next = this.queue.shift();
    if (next) return Promise.resolve(next);
    if (this.closed) return Promise.resolve([]);
    return new Promise((resolve) => {
      this.waiting = resolve;
    });
  }

  close() {
    this.closed = true;
    this.deliver([]);
  }

  write(data: string) {
    this.bytes.push(...Uint8Array.from(atob(data), (character) => character.charCodeAt(0)));
    for (;;) {
      if (this.phase === 0) {
        if (this.bytes.length < 12) return;
        this.bytes.splice(0, 12);
        this.phase++;
        this.deliver([1, this.requireTarget ? 22 : this.rejectCredentials ? 2 : 1]);
      } else if (this.phase === 1) {
        if (!this.bytes.length) return;
        this.bytes.shift();
        // Offer XVP to display its username/password/target challenge. No credentials are sent.
        if (this.requireTarget) {
          this.phase = 5;
          return;
        }
        if (this.rejectCredentials) {
          this.phase = 4;
          this.deliver(new Array<number>(16).fill(1));
        } else {
          this.phase++;
          this.deliver([0, 0, 0, 0]);
        }
      } else if (this.phase === 4) {
        if (this.bytes.length < 16) return;
        this.bytes.splice(0, 16);
        this.phase = 5;
        const reason = [...new TextEncoder().encode("Fixture rejected the credentials.")];
        this.deliver([0, 0, 0, 1, 0, 0, 0, reason.length, ...reason]);
        return;
      } else if (this.phase === 2) {
        if (!this.bytes.length) return;
        this.bytes.shift();
        this.phase++;
        this.deliver([
          0, 160, 0, 100, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16, 0, 0, 0, 0, 0, 0, 4, 84,
          101, 115, 116,
        ]);
      } else {
        const type = this.bytes[0];
        if (type === undefined) return;
        const length =
          type === 0
            ? 20
            : type === 2
              ? this.bytes.length < 4
                ? 0
                : 4 + ((this.bytes[2]! << 8) | this.bytes[3]!) * 4
              : type === 3
                ? 10
                : type === 4
                  ? 8
                  : type === 5
                    ? 6
                    : 0;
        if (!length || this.bytes.length < length) return;
        const message = this.bytes.splice(0, length);
        if (type === 4) this.keys.push(message);
        if (type === 5) this.pointers.push(message);
        if (type === 3 && !this.painted) {
          this.painted = true;
          this.deliver([0, 0, 0, 1, 0, 0, 0, 0, 0, 160, 0, 100, 0, 0, 0, 0]);
          const pixels = new Uint8Array(160 * 100 * 4);
          for (let offset = 0; offset < pixels.length; offset += 4)
            pixels.set([200, 80, 40, 0], offset);
          // Split the rectangle across reads, as on a TCP stream.
          for (let offset = 0; offset < pixels.length; offset += 4093)
            this.deliver([...pixels.subarray(offset, offset + 4093)]);
        }
      }
    }
  }
}
