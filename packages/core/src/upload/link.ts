/**
 * A serial link to a board, whatever carries it: a USB cable (USB-OTG on a phone), classic
 * Bluetooth (HC-05) or Bluetooth LE (HM-10, an ESP32). The uploaders only need to write bytes, wait
 * for bytes, and (on a cable) reset the board.
 */
export interface SerialLink {
  write(bytes: Uint8Array): Promise<void>;
  /** Pulse the board's reset (DTR/RTS low then high), where the link can: a USB cable can, Bluetooth cannot. */
  reset?(): Promise<void>;
  /** Change the speed (a USB cable; Bluetooth modules keep the speed they are set to). */
  setBaud?(baud: number): Promise<void>;
  close?(): Promise<void>;
}

/** Bytes as they arrive, with waiting for a count or a line. */
export class Received {
  private buf: number[] = [];

  push(bytes: Iterable<number>): void {
    for (const b of bytes) this.buf.push(b & 0xff);
  }

  clear(): void {
    this.buf = [];
  }

  get length(): number {
    return this.buf.length;
  }

  /**
   * Wait until `ready()` or `ms` have passed, looking every 5 ms. (Polling, not one long sleep, so
   * a link whose sleep drives an emulated chip stops as soon as the answer is in.)
   */
  private async wait(ms: number, ready: () => boolean, sleep: (ms: number) => Promise<void>): Promise<boolean> {
    for (let waited = 0; ; waited += 5) {
      if (ready()) return true;
      if (waited >= ms) return false;
      await sleep(Math.min(5, ms - waited));
    }
  }

  /** `count` bytes, or what came within `ms`. */
  async take(count: number, ms: number, sleep: (ms: number) => Promise<void>): Promise<number[]> {
    await this.wait(ms, () => this.buf.length >= count, sleep);
    return this.buf.splice(0, Math.min(count, this.buf.length));
  }

  /** The next line (without its line end) that matches, skipping others; undefined after `ms`. */
  async line(match: RegExp, ms: number, sleep: (ms: number) => Promise<void>): Promise<string | undefined> {
    const find = () => {
      for (;;) {
        const nl = this.buf.indexOf(10);
        if (nl < 0) return undefined;
        const text = String.fromCharCode(...this.buf.splice(0, nl + 1)).replace(/\r?\n$/, '');
        if (match.test(text)) return text;
      }
    };
    let found: string | undefined;
    await this.wait(ms, () => (found ??= find()) !== undefined, sleep);
    return found;
  }
}
